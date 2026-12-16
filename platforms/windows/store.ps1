# Build an unsigned Store submission. Local preview identities are for package
# inspection only. Signing and submission are separate publisher operations.
param(
    [Parameter(Mandatory)][string]$MakeAppx,
    [string]$Identity='TugboatHub.LocalPreview',
    [string]$Publisher='CN=Tugboat Hub Local Preview',
    [string]$PublisherName='Tugboat Hub Preview',
    [switch]$Still
)
$ErrorActionPreference='Stop'
$MakeAppx=(Resolve-Path -LiteralPath $MakeAppx).Path
if((Get-AuthenticodeSignature -LiteralPath $MakeAppx).Status -ne 'Valid'){throw 'Use MakeAppx from the Windows SDK.'}
if($Identity -notmatch '^[a-z0-9.-]{3,50}$' -or !$Publisher.StartsWith('CN=') -or !$PublisherName){throw 'Check the Partner Center identity.'}
$root=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
$version=(Get-Content -LiteralPath "$root\src\version.json" -Raw | ConvertFrom-Json).version
if($version -notmatch '^(\d+)\.(\d+)\.(\d+)(?:-preview\.(\d+))?$'){throw 'Check Hub version.'}
# Reserve the final revision for the Store. Keep preview numbers below the stable build.
$patch=[int]$Matches[3]*100+99
if($Matches[4]){
    if([int]$Matches[4] -gt 98){throw 'Preview number must be below 99.'}
    $patch=[int]$Matches[3]*100+[int]$Matches[4]
}
if($patch -gt 65535){throw 'Store build number is too large.'}
$packageVersion="$($Matches[1]).$($Matches[2]).$patch.0"
$setup=& "$PSScriptRoot\build.ps1" -Still:$Still | Select-Object -Last 1
$build=Split-Path -Parent $setup
$folder=Join-Path $build 'app'
if(!(Test-Path -LiteralPath "$folder\Tugboat Hub.exe") -or (Test-Path -LiteralPath "$folder\runtime\hub-channel.json")){
    throw 'Expected a newly staged desktop app with Store-managed updates.'
}
$media=Join-Path $folder 'StoreAssets'
New-Item -ItemType Directory -Path $media | Out-Null
Add-Type -AssemblyName System.Drawing
$image=[Drawing.Image]::FromFile("$folder\src\shell\icons\icon-512.png")
try{
    foreach($side in 44,50,150){
        $bitmap=[Drawing.Bitmap]::new($image,$side,$side)
        try{$bitmap.Save("$media\logo$side.png",[Drawing.Imaging.ImageFormat]::Png)}
        finally{$bitmap.Dispose()}
    }
}finally{$image.Dispose()}
$csc=Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
& $csc /nologo /target:winexe /platform:x64 /optimize+ /codepage:65001 "/out:$folder\HubStartup.exe" "$PSScriptRoot\Startup.cs" "$build\Version.cs"
if($LASTEXITCODE){throw 'Could not build the Store sign-in helper.'}

$manifest=@"
<?xml version="1.0" encoding="utf-8"?>
<Package xmlns="http://schemas.microsoft.com/appx/manifest/foundation/windows10"
 xmlns:uap="http://schemas.microsoft.com/appx/manifest/uap/windows10"
 xmlns:desktop="http://schemas.microsoft.com/appx/manifest/desktop/windows10"
 xmlns:rescap="http://schemas.microsoft.com/appx/manifest/foundation/windows10/restrictedcapabilities"
 IgnorableNamespaces="uap desktop rescap">
 <Identity Name="$Identity" Version="$packageVersion" Publisher="$([Security.SecurityElement]::Escape($Publisher))" ProcessorArchitecture="x64" />
 <Properties>
  <DisplayName>Tugboat Hub</DisplayName>
  <PublisherDisplayName>$([Security.SecurityElement]::Escape($PublisherName))</PublisherDisplayName>
  <Logo>StoreAssets\logo50.png</Logo>
 </Properties>
 <Dependencies><TargetDeviceFamily Name="Windows.Desktop" MinVersion="10.0.19041.0" MaxVersionTested="10.0.26100.0"/></Dependencies>
 <Resources><Resource Language="en-us"/></Resources>
 <Applications>
  <Application Id="Hub" Executable="Tugboat Hub.exe" EntryPoint="Windows.FullTrustApplication">
   <uap:VisualElements DisplayName="Tugboat Hub" Description="A shared home screen for your household"
    Square150x150Logo="StoreAssets\logo150.png" Square44x44Logo="StoreAssets\logo44.png" BackgroundColor="transparent"/>
   <Extensions>
    <desktop:Extension Category="windows.startupTask" Executable="HubStartup.exe" EntryPoint="Windows.FullTrustApplication">
     <desktop:StartupTask TaskId="TugboatHubStartup" Enabled="false" DisplayName="Tugboat Hub"/>
    </desktop:Extension>
   </Extensions>
  </Application>
 </Applications>
 <Capabilities><rescap:Capability Name="runFullTrust"/></Capabilities>
</Package>
"@
[IO.File]::WriteAllText("$folder\AppxManifest.xml",$manifest)
$out=Join-Path $build "Tugboat-Hub-$version-Windows-x64.msix"
& $MakeAppx pack /d $folder /p $out /h SHA256 2>&1 | Out-File -FilePath "$build\makeappx.log"
if($LASTEXITCODE){Get-Content "$build\makeappx.log" -Tail 10;throw 'Store package failed validation.'}
& $MakeAppx unpack /p $out /d "$build\unpacked" | Out-File -FilePath "$build\unpack.log"
if($LASTEXITCODE){throw 'Could not unpack the Store package.'}
foreach($name in 'Tugboat Hub.exe','HubStartup.exe','runtime\node.exe','tools\transfer.mjs','src\version.json'){
    if((Get-FileHash -LiteralPath "$folder\$name").Hash -ne (Get-FileHash -LiteralPath "$build\unpacked\$name").Hash){throw "Store package mismatch: $name"}
}
Write-Output $out
