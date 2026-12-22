# 桌面宠物系统监控守护进程
# 每 5 秒输出一行 JSON：前台窗口信息 + 网络累计字节 + IM Toast 通知（UTF-8）
# 由主进程 spawn 运行并流式解析，避免反复启动 PowerShell 的开销

[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = "SilentlyContinue"

Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public class DeskPetWin {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr hWnd, StringBuilder c, int n);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc cb, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT r);
  public struct RECT { public int L,T,R,B; }
  public delegate bool EnumWindowsProc(IntPtr h, IntPtr l);
}
"@

# UI Automation：用于抓 Toast 通知窗口里的好友名和消息内容
try {
  Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes -ErrorAction Stop
  $uiaOk = $true
} catch { $uiaOk = $false }

# 需要排除的"非活动"前台窗口：锁屏 / 桌面等
$skipNames = @("LockApp", "explorer", "logonui", "dwm", "SearchApp", "ApplicationFrameHost", "ShellExperienceHost")

# QQ / 微信等 IM 进程名（窗口标题兜底 + Toast 应用名匹配）
$imNames = @("QQ", "TIM", "WeChat", "Weixin", "DingTalk", "Feishu", "Lark")
# Toast 通知里可能出现的应用名（大小写不敏感），用于从通用 Toast 窗口中筛选出 IM
$toastAppHints = @(
  "微信","WeChat","Weixin",
  "QQ","TIM","腾讯QQ",
  "钉钉","DingTalk",
  "飞书","Feishu","Lark"
)

# 优化：网络累计字节变化很慢，没必要每 5 秒查一次 CIM（Get-NetAdapterStatistics 较重），
# 改为每 6 轮（约 30 秒）刷新一次，其余轮次复用缓存值。
# net_t 记录"这次计数是什么时候采的"：主进程必须用它算速率，
# 不能拿 5 秒的 tick 间隔当除数（否则 5/6 的轮次 delta 为 0，刷新那轮又放大约 6 倍）。
$netTick = 0
$rx = [long]0
$tx = [long]0
$netAt = [long]0
$sb = New-Object System.Text.StringBuilder 512

# Toast 去重：已经见过的 Toast 窗口 Handle（Toast 关闭后 Handle 释放，下次新 Toast Handle 不同）
# Toast 窗口只活 3-5 秒，所以每轮都扫，靠 Handle 去重避免重复上报
$seenToastHandles = @{}

function Get-ToastTexts($elem, [int]$depth = 0) {
  # 递归收集 UIA 子树里所有有意义的文本（Text / Edit / Document 控件的 NameProperty）
  # 返回 @(string) — 顺序从上到下，通常是 [应用名, 标题/好友, 正文/消息]
  $result = @()
  if ($depth -gt 8) { return $result }
  $name = [string]$elem.Current.Name
  $ctName = [string]$elem.Current.ControlType.ProgrammaticName
  $bounds = $elem.Current.BoundingRectangle
  if ($bounds.Width -gt 0 -and $bounds.Height -gt 0 -and $name -and $name.Trim().Length -gt 0) {
    # Text / Edit / Document / Pane 类型的元素 Name 通常就是可见文字
    if ($ctName -match 'Text|Edit|Document|Pane|Group|Button') {
      $t = $name.Trim()
      if ($t.Length -gt 300) { $t = $t.Substring(0, 300) }
      $result += $t
    }
  }
  try {
    $children = $elem.FindAll([System.Windows.Automation.TreeScope]::Children, [System.Windows.Automation.Condition]::TrueCondition)
    foreach ($c in $children) {
      $result += @(Get-ToastTexts $c ($depth + 1))
    }
  } catch { }
  return $result
}

function Parse-ToastEntry([string[]]$texts, [string]$appName) {
  # 从收集到的 Text 数组里推断好友名（sender）和消息内容（content）
  # Toast 常见形态：[应用名图标, "微信", "张三", "你好在吗"]
  #                 ["微信", "妈妈", "记得吃饭"]
  #                 [图标元素, 空, "张三", "你好"]
  # 策略：跳过等于应用名的那一行，其余按角色分配
  if (-not $texts -or $texts.Count -eq 0) { return $null }
  $lowerApp = $appName.ToLower()
  $filtered = @()
  foreach ($t in $texts) {
    if (-not $t) { continue }
    $tl = $t.ToLower().Trim()
    # 跳过图标/按钮的空名、与应用名完全相同的那行（避免把 "微信" 当作 sender）
    if ($tl -eq $lowerApp -or $tl -eq "") { continue }
    # 跳过纯按钮文字（"关闭"、"查看" 等）
    if ($tl -match '^(关闭|查看|忽略|标记已读|全部忽略)$') { continue }
    $filtered += $t.Trim()
  }
  if ($filtered.Count -eq 0) { return $null }

  # Toast 通知常见两种形态：
  #   好友名在前，消息在后：["张三", "你好"] → sender="张三", content="你好"
  #   消息和好友同行：["张三：你好"]        → sender="张三", content="你好"
  $sender = ""
  $content = ""
  if ($filtered.Count -eq 1) {
    $only = $filtered[0]
    if ($only -match '^([^:：，,]{1,20})[:：,，]\s*(.+)$') {
      $sender = $Matches[1].Trim()
      $content = $Matches[2].Trim()
    } else {
      # 无法拆分，把整行当作 content
      $content = $only
    }
  } else {
    # 多行：第一行通常是好友/标题，后面拼起来是 content
    # 但 Toast 也可能把消息体分成多行（长消息），所以 content = 除首行外的所有行拼接
    $sender = $filtered[0]
    $content = ($filtered[1..($filtered.Count - 1)] -join " ").Trim()
    if ($content -match '^([^:：，,]{1,20})[:：,，]\s*(.+)$') {
      # 第二行也是 "好友：消息" 形式，说明首行是应用名残留，用这行覆盖
      $sender = $Matches[1].Trim()
      $content = $Matches[2].Trim()
    }
  }
  if (-not $sender -and -not $content) { return $null }
  if ($sender.Length -gt 40) { $sender = $sender.Substring(0, 40) }
  if ($content.Length -gt 500) { $content = $content.Substring(0, 500) }
  return [PSCustomObject]@{ sender = $sender; content = $content }
}

function Scan-ToastNotifications() {
  # 扫描当前屏幕上的 Toast 通知窗口，返回 @(IM 相关的 Toast 条目)
  $results = @()
  if (-not $uiaOk) { return $results }

  $toastCandidates = @()
  $null = [DeskPetWin]::EnumWindows([DeskPetWin+EnumWindowsProc]{ param($h, $lp)
    $sb1 = New-Object System.Text.StringBuilder 256
    $sb2 = New-Object System.Text.StringBuilder 512
    [DeskPetWin]::GetClassName($h, $sb1, 256) | Out-Null
    [DeskPetWin]::GetWindowText($h, $sb2, 512) | Out-Null
    $cn = $sb1.ToString()
    $tt = $sb2.ToString()
    $vis = [DeskPetWin]::IsWindowVisible($h)
    $rect = New-Object DeskPetWin+RECT
    [DeskPetWin]::GetWindowRect($h, [ref]$rect) | Out-Null
    $w = $rect.R - $rect.L; $ht = $rect.B - $rect.T
    # Toast 窗口特征：尺寸在 (80,20)~(500,200) 之间、可见、类名常见 Toast/XAML 窗口
    if ($vis -and $w -gt 80 -and $w -lt 600 -and $ht -gt 20 -and $ht -lt 220) {
      if ($cn -match 'Toast|Popup|Flyout|CoreWindow|DesktopWindowXamlSource' -or $tt -match '微信|WeChat|QQ|钉钉|飞书') {
        $toastCandidates += [PSCustomObject]@{ HWnd = $h; Class = $cn; Title = $tt }
      }
    }
    return $true
  }, [IntPtr]::Zero)

  foreach ($tc in $toastCandidates) {
    # 去重：同一个 Handle 只处理一次（Toast 消失后 Handle 才会释放）
    $key = $tc.HWnd.ToInt64()
    if ($seenToastHandles.ContainsKey($key)) { continue }

    try {
      $el = [System.Windows.Automation.AutomationElement]::FromHandle($tc.HWnd)
      $texts = @(Get-ToastTexts $el 0)
    } catch { continue }

    if (-not $texts -or $texts.Count -eq 0) {
      # 即使没抓到文本，也标记为见过，避免下一轮重试同一个 Handle
      $seenToastHandles[$key] = $true
      continue
    }

    # 匹配 IM 应用：Toast 窗口本身不带进程名，只能靠文本内容推断
    $matchedApp = $null
    foreach ($hint in $toastAppHints) {
      foreach ($t in $texts) {
        if ($t -match [regex]::Escape($hint)) { $matchedApp = $hint; break }
      }
      if ($matchedApp) { break }
    }
    if (-not $matchedApp) {
      # 不是 IM 应用的 Toast，跳过（但仍标记去重，避免下次又扫）
      $seenToastHandles[$key] = $true
      continue
    }

    $parsed = Parse-ToastEntry $texts $matchedApp
    if ($parsed) {
      $group = switch -Regex ($matchedApp.ToLower()) {
        'wechat|weixin' { 'wechat' }
        'qq|tim' { 'qq' }
        'dingtalk' { 'dingtalk' }
        'feishu|lark' { 'feishu' }
        default { 'im' }
      }
      $results += [PSCustomObject]@{
        source  = $group
        label   = $matchedApp
        sender  = $parsed.sender
        content = $parsed.content
      }
    }
    $seenToastHandles[$key] = $true
  }

  # 清理：放过期 Handle（窗口消失后 EnumWindows 不会再返回它）
  # 简单策略：只保留最近 200 个，守护进程 5 秒一轮，200 约 16 分钟的 Toast 量
  if ($seenToastHandles.Count -gt 200) {
    $keys = @($seenToastHandles.Keys | Select-Object -First 100)
    foreach ($k in $keys) { $seenToastHandles.Remove($k) }
  }
  return $results
}

while ($true) {
  $hwnd = [DeskPetWin]::GetForegroundWindow()
  $pidVal = 0
  [DeskPetWin]::GetWindowThreadProcessId($hwnd, [ref]$pidVal) | Out-Null

  $sb.Clear() | Out-Null
  [DeskPetWin]::GetWindowText($hwnd, $sb, $sb.Capacity) | Out-Null
  $title = $sb.ToString()

  $procName = "unknown"
  $procPath = ""
  if ($pidVal -gt 0) {
    $p = Get-Process -Id $pidVal -ErrorAction SilentlyContinue
    if ($p) {
      $procName = $p.ProcessName
      $procPath = $p.Path
    }
  }

  # 网络累计字节（物理网卡且已连接），30 秒刷新一次。
  # 注意：Get-NetAdapterStatistics 没有 State 属性（原来的 $_.State -eq 2 恒为假），
  # 过滤会退化成"所有适配器求和"，把 vEthernet / WSL / VPN 的流量重复计一遍，
  # 所以改成拿 Get-NetAdapter 的 HardwareInterface + Status 先求出物理网卡集合，
  # 再按 InterfaceAlias 对齐求和。
  if ($netTick -le 0) {
    $netTick = 6
    $phys = @{}
    Get-NetAdapter -ErrorAction SilentlyContinue |
      Where-Object { $_.HardwareInterface -and $_.Status -eq 'Up' } |
      ForEach-Object { $phys[[string]$_.Name] = $true }
    $adapters = @(Get-NetAdapterStatistics -ErrorAction SilentlyContinue)
    if ($phys.Count -gt 0) {
      $adapters = @($adapters | Where-Object {
        $phys.ContainsKey([string]$_.InterfaceAlias) -or $phys.ContainsKey([string]$_.Name)
      })
    }
    if ($adapters.Count -gt 0) {
      $rx = [long](($adapters | Measure-Object ReceivedBytes -Sum).Sum)
      $tx = [long](($adapters | Measure-Object SentBytes -Sum).Sum)
      $netAt = [DateTimeOffset]::Now.ToUnixTimeSeconds()
    }
  }
  $netTick--

  # QQ / 微信 / 钉钉等 IM 主窗口标题：一次 Get-Process 传入名字数组，替代逐个查询
  $ims = @()
  $imProcs = Get-Process -Name $imNames -ErrorAction SilentlyContinue
  foreach ($p in $imProcs) {
    if ($p.MainWindowTitle -and $p.MainWindowTitle.Trim().Length -gt 0) {
      $ims += [PSCustomObject]@{ name = $p.ProcessName; title = $p.MainWindowTitle }
    }
  }

  # Toast 通知扫描：每轮都扫（Toast 窗口只活 3-5 秒），靠 Handle 去重避免重复上报
  $imToasts = @(Scan-ToastNotifications)

  $obj = [PSCustomObject]@{
    t         = [DateTimeOffset]::Now.ToUnixTimeSeconds()
    fg_pid    = [int]$pidVal
    fg_name   = $procName
    fg_path   = $procPath
    fg_title  = $title
    rx        = $rx
    tx        = $tx
    net_t     = $netAt
    ims       = @($ims)
    im_toasts = @($imToasts)
  }
  $obj | ConvertTo-Json -Compress -Depth 4

  Start-Sleep -Seconds 5
}
