$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$node = (Get-Command node.exe -ErrorAction Stop).Source
$major = [int](& $node -p 'process.versions.node.split(".")[0]')
if ($major -lt 24) { throw 'Use o Node.js 24 ou superior.' }
if (-not (Test-Path -LiteralPath (Join-Path $PSScriptRoot 'dist\server\index.js'))) {
  & $node scripts/build.mjs
  if ($LASTEXITCODE -ne 0) { throw 'O build da Ponte falhou.' }
}
Write-Host 'Escolha uma senha local de pelo menos 12 caracteres. Ela vale apenas enquanto esta janela estiver aberta.'
$secure = Read-Host 'Senha local' -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try {
  $env:PONTE_LOCAL_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
  if ($env:PONTE_LOCAL_PASSWORD.Length -lt 12) { throw 'A senha precisa ter pelo menos 12 caracteres.' }
  $env:PONTE_LOCAL_DATA = Join-Path $env:LOCALAPPDATA 'BirthHub360\Ponte3Contas'
  Write-Host 'Abra http://127.0.0.1:4318/ no Chrome. Usuário: marcelo. Para desligar, pressione Ctrl+C.'
  & $node local/serve.mjs
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
  Remove-Item Env:PONTE_LOCAL_PASSWORD -ErrorAction SilentlyContinue
}
