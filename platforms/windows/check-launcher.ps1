# Exercise the unpacked launcher independently of Setup. This script runs
# under Windows PowerShell 5.1, with a private profile and no linked network.
param([Parameter(Mandatory=$true)][string]$Bundle)
$ErrorActionPreference='Stop'
$folder=(Resolve-Path -LiteralPath $Bundle).Path
$lab=Join-Path ([IO.Path]::GetTempPath()) ('HubDesktop-'+[Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $lab | Out-Null
$original=$env:LOCALAPPDATA
$priorLoopback=$env:HUB_LOOPBACK_ONLY
$priorPort=$env:HUB_HOME_PORT
$env:LOCALAPPDATA=Join-Path $lab 'profile'
$env:HUB_LOOPBACK_ONLY='1'
$env:HUB_HOME_PORT=[string](Get-Random -Minimum 42000 -Maximum 46000)
try{
if(!('Tugboat.HomeWindow' -as [type])){
  $null=[Reflection.Assembly]::LoadFrom((Join-Path $folder 'Tugboat Hub.exe'))
}
function Invoke-HubTrialRequest([string]$Action,$Parameters=@{}){
  $body=ConvertTo-Json -InputObject @{action=$Action;params=$Parameters} -Compress
  $answer=Invoke-RestMethod -Method Post -Uri "$origin/api/hub" -ContentType 'application/json' -Headers @{'Origin'=$origin;'X-Meadow-Token'=$token} -Body $body
  if(!$answer.ok){throw 'Expected a successful response'}
  return $answer.result
}
$seed=[Tugboat.Host]::new()
try{
  $url=$seed.Start($folder,$false,$false,$true)
  $origin=$url.Replace('/hub','')
  $page=Invoke-WebRequest -UseBasicParsing -Uri $url
  $token=[regex]::Match($page.Content,'window.MEADOW_TOKEN = "([\w-]+)"').Groups[1].Value
  $null=Invoke-HubTrialRequest 'add' @{requestId='seed-windows-task';text='Check the basil'}
}finally{$seed.Dispose()}

# Run the actual window against this temporary home. Suppress the one-time
# notification and browser launch, then close and reopen the same process.
$flags=[Reflection.BindingFlags]'Instance,NonPublic'
$type=[Tugboat.HomeWindow]
$gate=$type.GetMethod('CanApplyOnExit',[Reflection.BindingFlags]'Static,NonPublic')
$valid=[DateTime]::UtcNow.AddMinutes(1)
if(!$gate.Invoke($null,@($true,$true,$false,$false,'cached',$valid))){throw 'Expected an opted-in update on exit'}
foreach($skip in 0..5){
  $case=@($true,$true,$false,$false,'cached',$valid)
  $case[$skip]=@($false,$false,$true,$true,$null,[DateTime]::UtcNow.AddMinutes(-1))[$skip]
  if($gate.Invoke($null,$case)){throw "Unexpected automatic installation in case $skip"}
}
Write-Output 'Verified install-on-exit choices, manual setup, sample and expiry'
$prefs=Join-Path $env:LOCALAPPDATA 'Tugboat Hub\Home\windows-launch.txt'
$writeChoices=[Tugboat.HomeChoices].GetMethod('Save',[Reflection.BindingFlags]'Static,NonPublic')
$held=[IO.File]::Open($prefs,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
try{
  $writeChoices.Invoke($null,@($false,$true))
  try{
    $writeChoices.Invoke($null,@($true,$false))
    throw 'Changed locked preferences'
  }catch{
    if($_.Exception.GetBaseException() -isnot [IO.IOException]){throw}
  }
  if([IO.File]::ReadAllText($prefs) -ne 'computer-offline'){throw 'Lost previous preferences'}
}finally{$held.Dispose()}
$writeChoices.Invoke($null,@($true,$true))
if(![Tugboat.HomeChoices]::Load().Linked){throw 'Linked option not saved after lock released'}
$writeChoices.Invoke($null,@($false,$true))
Write-Output 'Verified that a locked preferences file survives launch and failed changes'
$form=$type.GetConstructor($flags,$null,[type[]]@([string]),$null).Invoke(@($folder))
try{
  $form.Opacity=0
  $form.ShowInTaskbar=$false
  $form.Show()
  $type.GetField('explained',$flags).SetValue($form,$true)
  $type.GetMethod('Run',$flags).Invoke($form,@($false,$true,$false))
  $tray=$type.GetField('tray',$flags).GetValue($form)
  $server=$type.GetField('server',$flags).GetValue($form)
  if($form.Visible -or !$tray.Visible -or !$server.Alive){throw 'Sign-in did not start quietly'}
  $type.GetMethod('Reveal',$flags).Invoke($form,$null)
  if(!$form.Visible){throw 'Second launch did not reveal Hub'}
  $form.Close()
  [Windows.Forms.Application]::DoEvents()
  if($form.IsDisposed -or $form.Visible -or !$tray.Visible -or !$server.Alive){throw 'Closing stopped the saved home'}
  $page=Invoke-WebRequest -UseBasicParsing -Uri "$origin/hub"
  if($page.StatusCode -ne 200){throw 'Tray home unavailable'}
  $type.GetMethod('Reveal',$flags).Invoke($form,$null)
  $type.GetMethod('Stop',$flags).Invoke($form,$null)
  if($tray.Visible -or $server.Alive){throw 'Explicit stop left the server running'}
  $form.Close()
}finally{$form.Dispose()}
Write-Output 'Verified quiet start, background close, reopen and explicit stop'
$profileRoot=$env:LOCALAPPDATA
$archive=Join-Path $lab 'Saved home.tugboat'
$recovery=[Tugboat.HomeWindow]::Transfer($folder,$true,$archive,'')
try{
  $env:LOCALAPPDATA=Join-Path $lab 'fresh'
  try{
    [Tugboat.HomeWindow]::Transfer($folder,$false,$archive,'invalid') | Out-Null
    throw 'Accepted invalid code'
  }catch{if($_.Exception.GetBaseException().Message -notmatch 'recovery code'){throw}}
  $answer=[Tugboat.HomeWindow]::Transfer($folder,$false,$archive,$recovery)
  if($answer -ne 'RESTORED'){throw 'Restore failed'}
  $server=[Tugboat.Host]::new()
  try{
    $url=$server.Start($folder,$false,$false,$true)
    $origin=$url.Replace('/hub','')
    $page=Invoke-WebRequest -UseBasicParsing -Uri $url
    $token=[regex]::Match($page.Content,'window.MEADOW_TOKEN = "([\w-]+)"').Groups[1].Value
    if((Invoke-HubTrialRequest 'home').tasks[0].text -ne 'Check the basil'){throw 'Restore missing task'}
  }finally{$server.Dispose()}
}finally{$env:LOCALAPPDATA=$profileRoot;$recovery=$null}
Write-Output 'Verified graphical launcher backup, bad key and restored home'
}finally{
  $env:LOCALAPPDATA=$original
  $env:HUB_LOOPBACK_ONLY=$priorLoopback
  $env:HUB_HOME_PORT=$priorPort
  $temporaryRoot=[IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')+'\'
  if([IO.Path]::GetFullPath($lab).StartsWith($temporaryRoot) -and (Split-Path $lab -Leaf) -match '^HubDesktop-[0-9a-f]{32}$'){
    Remove-Item -LiteralPath $lab -Recurse -Force
  }
}
