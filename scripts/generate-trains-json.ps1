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

function Get-TrainNumber($item) {
  $number = [string]$item.train_number
  if (-not $number) { $number = [string]$item.trainNumber }
  if (-not $number) { $number = [string]$item.number }
  return $number.Trim()
}

function Get-TrainName($item) {
  $name = [string]$item.train_name
  if (-not $name) { $name = [string]$item.trainName }
  if (-not $name) { $name = [string]$item.name }
  return $name.Trim()
}

Write-Host "Downloading complete train directory..."
$directoryData = Invoke-RailRadarJson "https://api.railradar.in/v1/lookup/trains"

Write-Host "Downloading richer active-train details..."
$detailData = Invoke-RailRadarJson "https://api.railradar.in/v1/lookup/trains/filter"

$byNumber = @{}

# The complete directory endpoint may return either an object map or an array.
if ($directoryData -is [System.Collections.IDictionary]) {
  foreach ($entry in $directoryData.GetEnumerator()) {
    $number = [string]$entry.Key
    if ($number) {
      $byNumber[$number] = [ordered]@{
        train_number = $number
        train_name = [string]$entry.Value
      }
    }
  }
} elseif ($directoryData -is [pscustomobject]) {
  foreach ($entry in $directoryData.PSObject.Properties) {
    $number = [string]$entry.Name
    if ($number) {
      $byNumber[$number] = [ordered]@{
        train_number = $number
        train_name = [string]$entry.Value
      }
    }
  }
} else {
  foreach ($item in $directoryData) {
    $number = Get-TrainNumber $item
    if ($number) {
      $byNumber[$number] = [ordered]@{
        train_number = $number
        train_name = Get-TrainName $item
      }
    }
  }
}

# Enrich matching records with every non-empty field supplied by the filter endpoint.
foreach ($detail in $detailData) {
  $number = Get-TrainNumber $detail
  if (-not $number) { continue }

  if (-not $byNumber.ContainsKey($number)) {
    $byNumber[$number] = [ordered]@{
      train_number = $number
      train_name = Get-TrainName $detail
    }
  }

  foreach ($property in $detail.PSObject.Properties) {
    if ($null -ne $property.Value -and "$($property.Value)".Length -gt 0) {
      $byNumber[$number][$property.Name] = $property.Value
    }
  }
}

$trains = @($byNumber.Values | Sort-Object { [string]$_.train_number })
$parentDirectory = Split-Path -Parent $OutputPath
if ($parentDirectory -and -not (Test-Path $parentDirectory)) {
  New-Item -ItemType Directory -Path $parentDirectory -Force | Out-Null
}

$trains | ConvertTo-Json -Depth 100 | Set-Content -Path $OutputPath -Encoding UTF8

Write-Host "Saved $($trains.Count) trains to $OutputPath"
Write-Host "Complete directory records are retained; active-train metadata is merged where available."
