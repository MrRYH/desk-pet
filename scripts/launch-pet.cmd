@echo off
rem Launched by Windows Task Scheduler to keep desk pet alive.
cd /d "C:\Users\Mr_ruan\Coze\Drive\编程专家\desk-pet"
"C:\Users\Mr_ruan\Coze\Drive\编程专家\desk-pet\node_modules\electron\dist\electron.exe" . > "C:\Users\Mr_ruan\Coze\Drive\编程专家\desk-pet\logs\run-task.log" 2>&1