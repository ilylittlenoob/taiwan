# 台灣山路：只給這台電腦使用的小型網頁伺服器，只開放 localhost，外部連不進來。
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot 'web')).TrimEnd('\') + '\'
$types = @{
  '.html' = 'text/html; charset=utf-8'; '.js' = 'text/javascript; charset=utf-8'; '.css' = 'text/css; charset=utf-8'
  '.json' = 'application/json; charset=utf-8'; '.bin' = 'application/octet-stream'
}
$Host.UI.RawUI.WindowTitle = '台灣山路（關閉這個視窗就會結束遊戲）'

function Test-Running([int]$port) {
  try {
    $r = Invoke-WebRequest -Uri "http://localhost:$port/" -UseBasicParsing -TimeoutSec 2
    return $r.Headers['X-Game'] -eq 'taiwan-mountain-roads'
  } catch { return $false }
}

# 盡量固定用同一個連接埠，玩家的設定才會保留
$listener = $null
foreach ($port in 5199, 5299, 5399, 5499) {
  $try = New-Object Net.HttpListener
  $try.Prefixes.Add("http://localhost:$port/")
  try { $try.Start(); $listener = $try; break } catch {
    if (Test-Running $port) {
      if (-not $env:TMR_NO_BROWSER) { Start-Process "http://localhost:$port/" }
      exit
    }
  }
}
if (-not $listener) {
  Write-Host '無法啟動：需要的連接埠都被其他程式占用。請重新開機後再試一次。' -ForegroundColor Yellow
  Read-Host '按 Enter 結束'
  exit 1
}

$url = "http://localhost:$port/"
Write-Host ''
Write-Host '  台灣山路 Taiwan Mountain Roads' -ForegroundColor Cyan
Write-Host ''
Write-Host "  遊戲已在瀏覽器開啟：$url"
Write-Host '  玩的時候請不要關閉這個視窗，關閉後遊戲就會結束。'
Write-Host '  建議使用 Chrome 或 Edge。'
if (-not $env:TMR_NO_BROWSER) { Start-Process $url }

while ($listener.IsListening) {
  # 分段等待，Ctrl+C 才有反應
  $task = $listener.GetContextAsync()
  while (-not $task.Wait(300)) { }
  $res = $task.Result.Response
  try {
    $path = [Uri]::UnescapeDataString($task.Result.Request.Url.AbsolutePath).TrimStart('/')
    if ($path -eq '') { $path = 'index.html' }
    $file = [IO.Path]::GetFullPath((Join-Path $root $path))
    $res.Headers['X-Game'] = 'taiwan-mountain-roads'
    $res.Headers['Cache-Control'] = 'no-cache'
    if ($file.StartsWith($root, [StringComparison]::OrdinalIgnoreCase) -and [IO.File]::Exists($file)) {
      $type = $types[[IO.Path]::GetExtension($file).ToLower()]
      $res.ContentType = if ($type) { $type } else { 'application/octet-stream' }
      $bytes = [IO.File]::ReadAllBytes($file)
      $res.ContentLength64 = $bytes.Length
      if ($task.Result.Request.HttpMethod -ne 'HEAD') { $res.OutputStream.Write($bytes, 0, $bytes.Length) }
    } else { $res.StatusCode = 404 }
  } catch { } finally { try { $res.Close() } catch { } }
}
