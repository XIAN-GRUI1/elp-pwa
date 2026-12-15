$ErrorActionPreference = "Stop"
$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$port = 8765

function Test-PortInUse([int] $candidate) {
  $client = New-Object System.Net.Sockets.TcpClient
  try {
    $pending = $client.BeginConnect("127.0.0.1", $candidate, $null, $null)
    if (-not $pending.AsyncWaitHandle.WaitOne(120)) { return $false }
    $client.EndConnect($pending)
    return $true
  } catch {
    return $false
  } finally {
    $client.Close()
  }
}

while (Test-PortInUse $port) { $port += 1 }
Set-Location -LiteralPath $root
Write-Host "ELP PWA starting: http://127.0.0.1:$port" -ForegroundColor Green
Write-Host "Open this address on this computer. For phone access, deploy this folder to HTTPS." -ForegroundColor DarkGray
Write-Host "Close this window to stop the service." -ForegroundColor DarkGray
Start-Process "http://127.0.0.1:$port"
python -m http.server $port --bind 127.0.0.1
