# Run this yourself with the short-lived access token from your signed-in owner
# session. The token is hidden, kept in memory, and never written to a file/log.
$ErrorActionPreference = 'Stop'
$appRoot = Split-Path -Parent $PSScriptRoot
$publicConfig = @{}
foreach ($configLine in [System.IO.File]::ReadAllLines((Join-Path $appRoot '.env'))) {
  if ($configLine -match '^\s*(EXPO_PUBLIC_SUPABASE_(?:URL|ANON_KEY))\s*=\s*(.*?)\s*$') {
    $publicConfig[$Matches[1]] = $Matches[2].Trim('"', "'")
  }
}
$apiUrl = $publicConfig['EXPO_PUBLIC_SUPABASE_URL']
if ($apiUrl -ne 'https://lrbtilnkcigfagbqvwnn.supabase.co') { throw 'The public app URL must match the linked project before sending an owner token.' }
$publicKey = $publicConfig['EXPO_PUBLIC_SUPABASE_ANON_KEY']
if (-not $publicKey) { throw 'Set the app public Supabase key in .env first.' }
$hiddenToken = Read-Host 'Paste your signed-in owner access token (hidden)' -AsSecureString
$tokenPointer = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($hiddenToken)
try {
  $ownerAccessToken = [System.Runtime.InteropServices.Marshal]::PtrToStringBSTR($tokenPointer)
  $requestHeaders = @{ apikey = $publicKey; Authorization = "Bearer $ownerAccessToken" }
  $body = @{ query = 'Dubai Mall'; bias = @{ lat = 25.2048; lng = 55.2708 }; country = $null } | ConvertTo-Json -Compress
  $statusCode = $null
  $payload = $null
  try {
    $response = Invoke-WebRequest -UseBasicParsing -Method Post -Uri "$apiUrl/functions/v1/search-address" -Headers $requestHeaders -ContentType 'application/json' -Body $body -TimeoutSec 25
    $statusCode = [int]$response.StatusCode
    $payload = $response.Content | ConvertFrom-Json
  } catch {
    $failureRecord = $_
    if (-not $failureRecord.Exception.Response) { throw 'The function could not be reached. No token or request details were logged.' }
    $statusCode = [int]$failureRecord.Exception.Response.StatusCode
    $errorText = $failureRecord.ErrorDetails.Message
    if ([string]::IsNullOrWhiteSpace($errorText)) {
      if ($failureRecord.Exception.Response -is [System.Net.HttpWebResponse]) {
        $errorReader = [System.IO.StreamReader]::new($failureRecord.Exception.Response.GetResponseStream())
        try { $errorText = $errorReader.ReadToEnd() } finally { $errorReader.Dispose() }
      } else {
        $errorText = $failureRecord.Exception.Response.Content.ReadAsStringAsync().GetAwaiter().GetResult()
      }
    }
    try { $payload = $errorText | ConvertFrom-Json -ErrorAction Stop } catch { $payload = $null }
  }
  [pscustomobject]@{
    status = $statusCode
    code = $(if ($payload.error) { $payload.error.code } elseif ($statusCode -ge 400) { $payload.code } else { $null })
    provider = $payload.provider
    suggestion_count = $(if ($null -eq $payload.suggestions) { 0 } else { @($payload.suggestions).Count })
  } | ConvertTo-Json -Compress
} finally {
  $ownerAccessToken = $null
  $requestHeaders = $null
  [System.Runtime.InteropServices.Marshal]::ZeroFreeBSTR($tokenPointer)
  $hiddenToken.Dispose()
}
