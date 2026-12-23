<# :
@echo off
set "ARCHIVO=%~f0"
powershell -NoProfile -Command "& ([scriptblock]::Create([IO.File]::ReadAllText($env:ARCHIVO))) %*"
exit /b
#>
param([string]$Direccion)

<#
Deja este computador, conectado al televisor por HDMI, como la pantalla de la
sala: la cartelera se abre sola al encender, a pantalla completa y con sonido, y
el equipo no se duerme. Para los televisores donde no se puede instalar la app.
Guía: docs/TELEVISORES.md

  Doble clic                                 pregunta la dirección e instala
  pantalla-fija.cmd turnos.midominio.com     instala con esa dirección
  pantalla-fija.cmd quitar                   deja el computador como estaba
#>

$ErrorActionPreference = 'Stop'
$nombre = 'Turnetix TV'
$carpeta = Join-Path $env:LOCALAPPDATA 'TurnetixTV'
$energiaDeAntes = Join-Path $carpeta 'energia.json'
$accesos = 'Desktop', 'Startup' | ForEach-Object { Join-Path ([Environment]::GetFolderPath($_)) "$nombre.lnk" }
# Apagar la pantalla, suspender e hibernar: solo con corriente, no con batería.
$ajustes = 'SUB_VIDEO VIDEOIDLE', 'SUB_SLEEP STANDBYIDLE', 'SUB_SLEEP HIBERNATEIDLE'

function Terminar([string]$mensaje) {
    Write-Host "`n$mensaje`n"
    [void](Read-Host 'Presione Entrar para cerrar')
    exit
}

# En segundos; 0 es "nunca". powercfg muestra de último el valor con batería y,
# antes de ese, el valor con corriente.
function Leer-Energia([string]$ajuste) {
    $partes = $ajuste.Split(' ')
    $cifras = @(powercfg /query SCHEME_CURRENT @partes | Select-String '0x[0-9a-f]{8}' | ForEach-Object { $_.Matches[0].Value })
    if ($cifras.Count -ge 2) { [Convert]::ToInt64($cifras[-2], 16) }
}

function Poner-Energia([string]$ajuste, [long]$segundos) {
    $partes = $ajuste.Split(' ')
    powercfg /setacvalueindex SCHEME_CURRENT @partes $segundos
    powercfg /setactive SCHEME_CURRENT
}

if ($Direccion -eq 'quitar') {
    $accesos | Where-Object { Test-Path $_ } | Remove-Item
    if (Test-Path $energiaDeAntes) {
        (Get-Content $energiaDeAntes -Raw | ConvertFrom-Json).PSObject.Properties | ForEach-Object { Poner-Energia $_.Name $_.Value }
    }
    if (Test-Path $carpeta) {
        try { Remove-Item $carpeta -Recurse -Force } catch { Terminar "Cierre primero la cartelera (Alt + F4) y vuelva a intentarlo." }
    }
    Terminar 'Listo: este computador ya no abre la cartelera. Quite también el televisor en el panel.'
}

$chrome = 'HKCU:', 'HKLM:' |
    ForEach-Object { (Get-ItemProperty "$_\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe" -ErrorAction SilentlyContinue).'(default)' } |
    Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
if (-not $chrome) { Terminar 'Falta Google Chrome. Instálelo desde google.com/chrome y vuelva a abrir este archivo.' }
$version = (Get-Item $chrome).VersionInfo.FileMajorPart
if ($version -lt 111) { Terminar "Google Chrome $version es muy viejo para la cartelera: actualícelo. En Windows 7 y 8 ya no se puede; hace falta Windows 10 o más nuevo." }

if (-not $Direccion) { $Direccion = Read-Host 'Dirección del sistema de turnos (por ejemplo, turnos.midominio.com)' }
$url = 'https://' + ($Direccion.Trim() -replace '^https?://' -replace '/.*$') + '/tv'
try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    [void](Invoke-WebRequest $url -UseBasicParsing -TimeoutSec 20)
} catch { Terminar "No se pudo abrir $url`n$($_.Exception.Message)`n`nRevise la dirección y la conexión a internet." }

[void](New-Item $carpeta -ItemType Directory -Force)
if (-not (Test-Path $energiaDeAntes)) {
    $antes = [ordered]@{}
    foreach ($ajuste in $ajustes) { $valor = Leer-Energia $ajuste; if ($null -ne $valor) { $antes[$ajuste] = $valor } }
    $antes | ConvertTo-Json | Set-Content $energiaDeAntes -Encoding ASCII
}
foreach ($ajuste in $ajustes) { if (Leer-Energia $ajuste) { Poner-Energia $ajuste 0 } }
$seDuerme = $ajustes | Where-Object { Leer-Energia $_ }

# Perfil propio: con el Chrome de siempre abierto, estas opciones se ignorarían.
# La de `autoplay` es la que deja sonar la voz sin que nadie toque la pantalla.
$opciones = "--kiosk $url --user-data-dir=`"$carpeta\chrome`" --autoplay-policy=no-user-gesture-required " +
    '--no-first-run --no-default-browser-check --disable-features=Translate --hide-crash-restore-bubble'
$consola = New-Object -ComObject WScript.Shell
foreach ($ruta in $accesos) {
    $acceso = $consola.CreateShortcut($ruta)
    $acceso.TargetPath = $chrome
    $acceso.Arguments = $opciones
    $acceso.Description = 'Cartelera de turnos a pantalla completa'
    $acceso.Save()
}

Write-Host "`nListo. La cartelera se abrirá sola cada vez que se encienda este computador."
if ($seDuerme) { Write-Host "OJO: no se pudo cambiar el ahorro de energía. En Configuración, Sistema, Inicio/apagado y suspensión, ponga todo en Nunca." }
Write-Host 'Ahora se abre: escriba en el panel (Ajustes, Sala de espera, Televisores) el código que aparezca.'
Write-Host 'Para salir de la cartelera: Alt + F4.'
[void](Read-Host "`nPresione Entrar para abrirla")
Start-Process $chrome $opciones
