# 桌面宠物系统监控守护进程
# 每 5 秒输出一行 JSON：前台窗口信息 + 网络累计字节（UTF-8）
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
}
"@

# 需要排除的“非活动”前台窗口：锁屏 / 桌面等
$skipNames = @("LockApp", "explorer", "logonui", "dwm", "SearchApp", "ApplicationFrameHost", "ShellExperienceHost")

# QQ / 微信等 IM 主窗口标题（消息提醒兜底：标题出现未读数时提醒）
$imNames = @("QQ", "TIM", "WeChat", "Weixin", "DingTalk", "Feishu", "Lark")

while ($true) {
  $hwnd = [DeskPetWin]::GetForegroundWindow()
  $pidVal = 0
  [DeskPetWin]::GetWindowThreadProcessId($hwnd, [ref]$pidVal) | Out-Null

  $title = ""
  $sb = New-Object System.Text.StringBuilder 512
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

  # 网络累计字节（所有 up 网卡求和）
  $rx = [long]0
  $tx = [long]0
  $adapters = Get-NetAdapterStatistics -ErrorAction SilentlyContinue | Where-Object { $_.State -eq 2 -or $_.ReceivedBytes -gt 0 -or $_.SentBytes -gt 0 }
  if ($adapters) {
    $rx = [long](($adapters | Measure-Object ReceivedBytes -Sum).Sum)
    $tx = [long](($adapters | Measure-Object SentBytes -Sum).Sum)
  }

  # QQ / 微信 / 钉钉等 IM 主窗口标题
  $ims = @()
  foreach ($imName in $imNames) {
    $procs = Get-Process -Name $imName -ErrorAction SilentlyContinue
    foreach ($p in $procs) {
      if ($p.MainWindowTitle -and $p.MainWindowTitle.Trim().Length -gt 0) {
        $ims += [PSCustomObject]@{ name = $p.ProcessName; title = $p.MainWindowTitle }
      }
    }
  }

  $obj = [PSCustomObject]@{
    t       = [DateTimeOffset]::Now.ToUnixTimeSeconds()
    fg_pid  = [int]$pidVal
    fg_name = $procName
    fg_path = $procPath
    fg_title= $title
    rx      = $rx
    tx      = $tx
    ims     = @($ims)
  }
  $obj | ConvertTo-Json -Compress -Depth 4

  Start-Sleep -Seconds 5
}