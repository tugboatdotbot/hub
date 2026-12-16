# Windows x64. A release channel requires a real signing identity.
param(
  [string]$NodeExe=(Get-Command node.exe).Source,
  [string]$NodeLicense,
  [string]$WhisperArchive,
  [string]$Channel,
  [string]$SigningThumbprint,
  [switch]$PortableOnly,
  [switch]$Still
)
$ErrorActionPreference="Stop"
if($PortableOnly -and ($Channel -or $SigningThumbprint)){throw "The installer channel and signing options require the installer build."}
if($Channel -and !$SigningThumbprint){throw "An update channel requires a signed build."}
function Set-HubSignature([string]$File) {
  if(!$SigningThumbprint){return}
  if($SigningThumbprint -notmatch '^[a-fA-F0-9]{40}$'){throw 'Use the certificate thumbprint from the signing machine.'}
  $signtool=(Get-Command signtool.exe -ErrorAction Stop).Source
  & $signtool sign /sha1 $SigningThumbprint /fd SHA256 /tr http://timestamp.digicert.com /td SHA256 $File
  if($LASTEXITCODE -ne 0 -or (Get-AuthenticodeSignature -LiteralPath $File).Status -ne 'Valid'){throw "Signature failed: $File"}
}
$root=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
$build=Join-Path $root ('build\windows\'+[Guid]::NewGuid().ToString('N').Substring(0,10))
$version=(Get-Content -LiteralPath (Join-Path $root 'src\version.json') -Raw | ConvertFrom-Json).version
if($version -notmatch '^\d+\.\d+\.\d+(-[a-zA-Z0-9.]+)?$'){throw 'Invalid version'}
$csc=Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$bundle=Join-Path $build 'app'
$setup=Join-Path $build ("Tugboat-Hub-"+$version+"-Setup.exe")
$runtime=Join-Path $bundle 'runtime'
New-Item -ItemType Directory -Path $build | Out-Null
# Pinned to nodejs.org/dist/v24.21.0/SHASUMS256.txt, win-x64/node.exe.
if((Get-FileHash -LiteralPath $NodeExe).Hash -ne 'ba4e6d110e8c1592a1ecd390f6b05f3da124b13871a5be62b341a07a853c6c32'){throw 'Use the verified Node 24.21.0 Windows x64 build.'}
if(!$NodeLicense){
  $NodeLicense=Join-Path $build 'node-LICENSE.txt'
  Invoke-WebRequest -UseBasicParsing -Uri 'https://raw.githubusercontent.com/nodejs/node/v24.21.0/LICENSE' -OutFile $NodeLicense
}
if((Get-FileHash -LiteralPath $NodeLicense).Hash -ne '5888dbb9a1d2b18f2c3e6c5f6af1b39de658372b402a0577b002777f14c62ace'){throw 'Verify the runtime license.'}
$flags=@('--catalog')
if(!$Still){$flags+='--tablet'}
& $NodeExe (Join-Path $root 'tools\pack-trial.mjs') $bundle @flags
if($LASTEXITCODE){throw 'Pack failed'}
# The desktop interface is the entry point for this package.
foreach($name in @('Try Tugboat Hub.cmd','Meadow with ChatGPT.cmd','Try Meadow.cmd','Read me.txt','start.sh')){
  Remove-Item -LiteralPath (Join-Path $bundle $name)
}
New-Item -ItemType Directory -Path $runtime | Out-Null
Copy-Item -LiteralPath $NodeExe -Destination (Join-Path $runtime 'node.exe')
Copy-Item -LiteralPath $NodeLicense -Destination (Join-Path $runtime 'LICENSE.txt')
$voice=Join-Path $runtime 'whisper'
if(!$WhisperArchive){
  $WhisperArchive=Join-Path $env:LOCALAPPDATA 'crew-kit-tools\whisper\downloads\whisper-bin-x64.zip'
  if(!(Test-Path -LiteralPath $WhisperArchive)){
    $WhisperArchive=Join-Path $build 'whisper-bin-x64.zip'
    $url=(& $NodeExe --input-type=module -e "import {DOWNLOADS} from './src/core/vendor/tugboat-shared/speech.ts'; console.log(DOWNLOADS.program['win32-x64'].url)")
    if($LASTEXITCODE -ne 0){throw 'Run from the repository root.'}
    Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $WhisperArchive
  }
}
& $NodeExe (Join-Path $root 'tools\voice.mjs') bundle --archive $WhisperArchive $voice
if($LASTEXITCODE -ne 0){throw 'Voice runtime verification failed'}
if($SigningThumbprint){
  # Preserve trusted upstream signatures. Recompute file hashes after signing.
  $record=Join-Path $voice 'files.json'
  $manifest=Get-Content -LiteralPath $record -Raw | ConvertFrom-Json
  foreach($entry in $manifest.files.PSObject.Properties){
    $file=Join-Path $voice $entry.Name
    if((Get-AuthenticodeSignature -LiteralPath $file).Status -ne 'Valid'){Set-HubSignature $file}
    $entry.Value.sha256=(Get-FileHash -LiteralPath $file).Hash.ToLowerInvariant()
    $entry.Value.bytes=(Get-Item -LiteralPath $file).Length
  }
  [IO.File]::WriteAllText($record,($manifest | ConvertTo-Json -Depth 5))
}
# A portable distribution is independent of the graphical installer and its channel.
$portable=Join-Path $build 'Tugboat Hub'
Copy-Item -LiteralPath $bundle -Destination $portable -Recurse
$cmd=@(
  '@echo off','setlocal','cd /d "%~dp0" || exit /b 1',
  'set "NODE_OPTIONS="','set "NODE_PATH="','set "NODE_TLS_REJECT_UNAUTHORIZED="',
  'set "HUB_VOICE=local"','"runtime\node.exe" tools\home.mjs --open --choose',
  'if errorlevel 1 pause'
)
[IO.File]::WriteAllLines((Join-Path $portable 'Open Tugboat Hub.cmd'),$cmd,[Text.Encoding]::ASCII)
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'portable.txt') -Destination (Join-Path $portable 'Read me.txt')
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip=Join-Path $build ("Tugboat-Hub-"+$version+"-Windows-x64.zip")
[IO.Compression.ZipFile]::CreateFromDirectory($portable,$zip,[IO.Compression.CompressionLevel]::Optimal,$true)
Write-Output $zip
if($Channel){
  Copy-Item -LiteralPath $Channel -Destination (Join-Path $runtime 'hub-channel.json')
  & $NodeExe (Join-Path $bundle 'tools\update.mjs') validate
  if($LASTEXITCODE){throw 'Check the public update channel file.'}
}
& (Join-Path $runtime 'node.exe') (Join-Path $bundle 'tools\check-build.mjs')
if($LASTEXITCODE){throw 'Staged home did not start.'}
if($PortableOnly){return}
$png=[IO.File]::ReadAllBytes((Join-Path $bundle 'src\shell\icons\icon-192.png'))
$ico=Join-Path $build 'hub.ico'
$writer=[IO.BinaryWriter]::new([IO.File]::Create($ico))
try{
  $writer.Write([byte[]]@(0,0,1,0,1,0,192,192,0,0,1,0,32,0))
  $writer.Write([int]$png.Length)
  $writer.Write([int]22)
  $writer.Write($png)
}finally{$writer.Close()}
$meta=Join-Path $build 'Version.cs'
$attrs='using System.Reflection; [assembly:AssemblyProduct("Tugboat Hub")] [assembly:AssemblyInformationalVersion("'+$version+'")] [assembly:AssemblyVersion("'+($version.Split('-')[0])+'.0")]'
[IO.File]::WriteAllText($meta,$attrs)
$opts=@('/nologo','/target:winexe','/platform:x64','/optimize+','/codepage:65001',"/win32icon:$ico",'/r:System.Windows.Forms.dll','/r:System.Drawing.dll','/r:System.IO.Compression.dll','/r:Microsoft.CSharp.dll')
& $csc @opts "/out:$bundle\Tugboat Hub.exe" (Join-Path $PSScriptRoot 'Hub.cs') (Join-Path $PSScriptRoot 'Desktop.cs') $meta
if($LASTEXITCODE){throw 'Launcher build failed'}
Set-HubSignature "$bundle\Tugboat Hub.exe"
$archive=Join-Path $build 'Payload.zip'
[IO.Compression.ZipFile]::CreateFromDirectory($bundle,$archive,[IO.Compression.CompressionLevel]::Optimal,$false)
$hash=(Get-FileHash -LiteralPath $archive).Hash.ToLowerInvariant()
$tag=Join-Path $build 'Hash.cs'
[IO.File]::WriteAllText($tag,'namespace Tugboat{public static class Build{public const string Digest="'+$hash+'";}}')
& $csc @opts "/out:$setup" "/resource:$archive,Payload.zip" (Join-Path $PSScriptRoot 'Setup.cs') $tag $meta
if($LASTEXITCODE){throw 'Setup build failed'}
Set-HubSignature $setup
Write-Output $setup
