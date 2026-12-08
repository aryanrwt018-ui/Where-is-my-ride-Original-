param(
  [string]$OutputPath = "public/trains.json"
)

$ErrorActionPreference = "Stop"
$secureKey = Read-Host "Enter your RailRadar API key" -AsSecureString
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureKey)
try {
  $apiKey = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
}

$headers = @{
  Authorization = "Bearer $apiKey"
  Accept = "application/json"
}

function Invoke-RailRadarJson([string]$Url) {
  $response = Invoke-RestMethod -Method Get -Uri $Url -Headers $headers
  if ($response.success -ne $true -or $null -eq $response.data) {
    throw "RailRadar returned an unsuccessful or unexpected response from $Url"
  }
  return $response.data
}

Write-Host "Downloading complete train directory..."
$directoryData = Invoke-RailRadarJson "https://api.railradar.in/v1/lookup/trains"

Write-Host "Downloading richer active-train details..."
$detailData = Invoke-RailRadarJson "https://api.railradar.in/v1/lookup/trains/filter"

$byNumber = @{}

if ($directoryData -is [System.Collections.IDictionary]) {
  foreach ($entry in $directoryData.GetEnumerator()) {
    $number = ([string]$entry.Key).Trim()
    if ($number) {
      $byNumber[$number] = [ordered]@{
        train_number = $number
        train_name = [string]$entry.Value
      }
    }
  }
} else {
  foreach ($item in $directoryData) {
    $number = [string]($item.train_number ?? $item.number)
    if ($number) {
      $name = [string]($item.train_name ?? $item.name)
      $byNumber[$number] = [ordered]@{ train_number = $number; train_name = $name }
    }
  }
}

foreach ($detail in $detailData) {
  $number = [string]($detail.train_number ?? $detail.number)
  if (-not $number) { continue }

  if (-not $byNumber.ContainsKey($number)) {
    $byNumber[$number] = [ordered]@{
      train_number = $number
      train_name = [string]($detail.train_name ?? $detail.name)
    }
  }

  foreach ($property in $detail.PSObject.Properties) {
    if ($null -ne $property.Value -and "$($property.Value)".Length -gt 0) {
      $byNumber[$number][$property.Name] = $property.Value
    }
  }
}

$trains = @($byNumber.Values | Sort-Object { [long]$_.train_number })
$directory = Split-Path -Parent $OutputPath
if ($directory -and -not (Test-Path $directory)) {
  New-Item -ItemType Directory -Path $directory -Force | Out-Null
}
$trains | ConvertTo-Json -Depth 100 | Set-Content -Path $OutputPath -Encoding utf8

Write-Host "Saved $($trains.Count) trains to $OutputPath"
Write-Host "Complete directory records are retained; active-train metadata is merged where available."
