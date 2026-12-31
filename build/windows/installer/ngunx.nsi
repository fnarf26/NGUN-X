!include "MUI2.nsh"

!define PRODUCT_NAME "NGUN-X"
!define PRODUCT_FULLNAME "NGUN-X Download Manager"
!define PRODUCT_VERSION "1.2.0"
!define PRODUCT_PUBLISHER "NGUN-X"
!define PRODUCT_EXE "ngun-x.exe"
!define UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\NGUN-X"

Unicode True
Name "${PRODUCT_FULLNAME} ${PRODUCT_VERSION}"
OutFile "..\..\..\build\release\NGUN-X-Setup-v${PRODUCT_VERSION}-windows-amd64.exe"
InstallDir "$LOCALAPPDATA\Programs\NGUN-X"
InstallDirRegKey HKCU "${UNINSTALL_KEY}" "InstallLocation"
RequestExecutionLevel user
SetCompressor /SOLID lzma

!define MUI_ABORTWARNING
!define MUI_ICON "..\..\..\build\windows\icon.ico"
!define MUI_UNICON "..\..\..\build\windows\icon.ico"
!define MUI_LANGDLL_ALLLANGUAGES
!define MUI_LANGDLL_WINDOWTITLE "Select Setup Language — ${PRODUCT_NAME}"
!define MUI_LANGDLL_INFO "Choose your preferred language for the installer and ${PRODUCT_NAME} (default: English)."
!define MUI_FINISHPAGE_RUN "$INSTDIR\${PRODUCT_EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "$(DESC_LaunchNow)"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

; English listed first = default language
!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "Indonesian"

LangString DESC_LaunchNow ${LANG_ENGLISH} "Launch ${PRODUCT_NAME} now"
LangString DESC_LaunchNow ${LANG_INDONESIAN} "Jalankan ${PRODUCT_NAME} sekarang"

Function .onInit
  !insertmacro MUI_LANGDLL_DISPLAY
FunctionEnd

Section "NGUN-X Core" SecCore
  SetOutPath "$INSTDIR"
  File "..\..\..\build\bin\ngun-x.exe"
  File /nonfatal "..\..\..\build\bin\yt-dlp.exe"

  SetOutPath "$INSTDIR\extension\chrome"
  File /r "..\..\..\extension\chrome\*.*"

  SetOutPath "$INSTDIR\extension\firefox"
  File /r "..\..\..\extension\firefox\*.*"

  SetOutPath "$INSTDIR\extension"
  File "..\..\..\extension\README.md"

  SetOutPath "$INSTDIR"
  WriteUninstaller "$INSTDIR\Uninstall.exe"

  ; Persist chosen setup language (en / id) so NGUN-X uses it on first launch
  StrCpy $0 "en"
  StrCmp $LANGUAGE ${LANG_INDONESIAN} 0 +2
  StrCpy $0 "id"
  FileOpen $1 "$INSTDIR\language.txt" w
  FileWrite $1 $0
  FileClose $1
  CreateDirectory "$APPDATA\NGUN-X"
  FileOpen $1 "$APPDATA\NGUN-X\language.txt" w
  FileWrite $1 $0
  FileClose $1

  ; Register Chrome/Edge/Brave/Firefox Native Messaging host for auto-launch downloads
  ExecWait '"$INSTDIR\${PRODUCT_EXE}" --register-native-host'

  ; Desktop & Start Menu Shortcuts
  CreateShortCut "$DESKTOP\${PRODUCT_NAME}.lnk" "$INSTDIR\${PRODUCT_EXE}" "" "$INSTDIR\${PRODUCT_EXE}" 0
  CreateDirectory "$SMPROGRAMS\${PRODUCT_NAME}"
  CreateShortCut "$SMPROGRAMS\${PRODUCT_NAME}\${PRODUCT_NAME}.lnk" "$INSTDIR\${PRODUCT_EXE}" "" "$INSTDIR\${PRODUCT_EXE}" 0
  CreateShortCut "$SMPROGRAMS\${PRODUCT_NAME}\Uninstall ${PRODUCT_NAME}.lnk" "$INSTDIR\Uninstall.exe"

  ; Windows Add/Remove Programs Metadata
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayName" "${PRODUCT_FULLNAME}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayVersion" "${PRODUCT_VERSION}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "Publisher" "${PRODUCT_PUBLISHER}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayIcon" "$INSTDIR\${PRODUCT_EXE}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoRepair" 1
SectionEnd

Section "Uninstall"
  Delete "$DESKTOP\${PRODUCT_NAME}.lnk"
  Delete "$SMPROGRAMS\${PRODUCT_NAME}\${PRODUCT_NAME}.lnk"
  Delete "$SMPROGRAMS\${PRODUCT_NAME}\Uninstall ${PRODUCT_NAME}.lnk"
  RMDir "$SMPROGRAMS\${PRODUCT_NAME}"

  Delete "$INSTDIR\ngun-x.exe"
  Delete "$INSTDIR\yt-dlp.exe"
  Delete "$INSTDIR\language.txt"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir /r "$INSTDIR\extension"
  RMDir "$INSTDIR"

  DeleteRegKey HKCU "${UNINSTALL_KEY}"
SectionEnd
