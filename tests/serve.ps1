# Local test server (127.0.0.1 only, read-only). No extra software needed.
#   powershell -NoProfile -ExecutionPolicy Bypass -File tests/serve.ps1
#   then open http://127.0.0.1:8765/tests/test.html
param([int]$Port = 8765)
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$types = @{ '.html' = 'text/html; charset=utf-8'; '.js' = 'text/javascript; charset=utf-8'; '.json' = 'application/json; charset=utf-8';
  '.css' = 'text/css; charset=utf-8'; '.gs' = 'text/plain; charset=utf-8'; '.md' = 'text/plain; charset=utf-8'; '.png' = 'image/png' }
$l = [System.Net.HttpListener]::new()
$l.Prefixes.Add("http://127.0.0.1:$Port/")
$l.Start()
Write-Host "serving $root on http://127.0.0.1:$Port/"
while ($l.IsListening) {
  $c = $l.GetContext()
  try {
    $rel = [Uri]::UnescapeDataString($c.Request.Url.AbsolutePath.TrimStart('/'))
    if ($rel -eq '') { $rel = 'index.html' }
    $path = [IO.Path]::GetFullPath((Join-Path $root $rel))
    if (-not $path.StartsWith($root) -or -not (Test-Path $path -PathType Leaf)) { $c.Response.StatusCode = 404 }
    else {
      $bytes = [IO.File]::ReadAllBytes($path)
      $ext = [IO.Path]::GetExtension($path).ToLower()
      $c.Response.ContentType = if ($types[$ext]) { $types[$ext] } else { 'application/octet-stream' }
      $c.Response.Headers.Add('Cache-Control', 'no-store')
      $c.Response.OutputStream.Write($bytes, 0, $bytes.Length)
    }
  } catch { $c.Response.StatusCode = 500 }
  $c.Response.Close()
}
