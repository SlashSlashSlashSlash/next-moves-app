; Builds NextMoves-Setup.exe: one installer that carries the app and every file it needs.
; Usage (CI does this): ISCC /DAppVersion=1.1.0 /DStageDir=<staged folder> /O<out dir> NextMoves.iss

#ifndef AppVersion
  #define AppVersion "1.0.0"
#endif
#ifndef StageDir
  #define StageDir "..\..\stage"
#endif

[Setup]
AppId={{B6C8E5A0-4C1F-4C7B-9D3A-2E5F7A9C1D11}
AppName=Next Moves
AppVersion={#AppVersion}
AppPublisher=Next Moves
; Per-user install so the app can write agent_memory/ (offline database) without admin rights.
PrivilegesRequired=lowest
DefaultDirName={localappdata}\Programs\Next Moves
DefaultGroupName=Next Moves
DisableProgramGroupPage=yes
OutputBaseFilename=NextMoves-Setup
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
UninstallDisplayIcon={app}\NextMovesDesktop.exe

[Tasks]
Name: "desktopicon"; Description: "Create a desktop shortcut"; Flags: unchecked

[Files]
Source: "{#StageDir}\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion

[Icons]
Name: "{autoprograms}\Next Moves"; Filename: "{app}\NextMovesDesktop.exe"; WorkingDir: "{app}"
Name: "{autodesktop}\Next Moves"; Filename: "{app}\NextMovesDesktop.exe"; WorkingDir: "{app}"; Tasks: desktopicon

[Run]
Filename: "{app}\NextMovesDesktop.exe"; Description: "Launch Next Moves"; WorkingDir: "{app}"; Flags: nowait postinstall skipifsilent
