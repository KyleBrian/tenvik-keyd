!macro customInstall
  ; The Tenvik Windows installer also installs the local RouterOS execution
  ; service. The service keeps its own tenant-scoped identity and DPAPI
  ; credential store; it is not a second customer-facing application.
  IfFileExists "$INSTDIR\resources\site-runtime\install.ps1" 0 siteRuntimeMissing

  ; Keep a durable record of the child installer result. This is useful when
  ; the customer or CI runner is operating in silent mode.
  FileOpen $R0 "$INSTDIR\site-runtime-install.log" a
  FileWrite $R0 "Starting Tenvik site runtime installation.$\r$\n"
  FileClose $R0

  ; nsExec runs console processes without creating a visible console window.
  ; Keep installation synchronous so service registration failures still abort setup.
  nsExec::ExecToLog '"$WINDIR\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "$INSTDIR\resources\site-runtime\install.ps1" -PackagePath "$INSTDIR\resources\site-runtime\payload" -Upgrade -LogPath "$INSTDIR\site-runtime-install-details.log"'
  Pop $0

  FileOpen $R0 "$INSTDIR\site-runtime-install.log" a
  FileWrite $R0 "install.ps1 exit code: $0$\r$\n"
  FileClose $R0
  IntCmp $0 0 siteRuntimeInstalled siteRuntimeInstallFailed siteRuntimeInstallFailed

siteRuntimeMissing:
  IfSilent siteRuntimeMissingSilent siteRuntimeMissingInteractive
siteRuntimeMissingInteractive:
  MessageBox MB_ICONSTOP|MB_OK "Tenvik could not find its bundled site runtime. Setup has been stopped."
siteRuntimeMissingSilent:
  Abort

siteRuntimeInstallFailed:
  IfSilent siteRuntimeInstallFailedSilent siteRuntimeInstallFailedInteractive
siteRuntimeInstallFailedInteractive:
  MessageBox MB_ICONSTOP|MB_OK "Tenvik could not install or upgrade its local site service (exit code $0). Review $INSTDIR\site-runtime-install.log and the Windows service logs, then run the Tenvik installer again."
siteRuntimeInstallFailedSilent:
  Abort

siteRuntimeInstalled:
!macroend

!macro customUnInstall
  ; Remove the service and application binaries, but preserve protected
  ; ProgramData settings and secrets for an intentional reinstall/recovery.
  IfFileExists "$INSTDIR\resources\site-runtime\uninstall.ps1" 0 siteRuntimeUninstallDone
  ; nsExec runs console processes without creating a visible console window.
  ; Keep installation synchronous so service registration failures still abort setup.
  nsExec::ExecToLog '"$WINDIR\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "$INSTDIR\resources\site-runtime\install.ps1" -PackagePath "$INSTDIR\resources\site-runtime\payload" -Upgrade -LogPath "$INSTDIR\site-runtime-install-details.log"'
  Pop $0
  IntCmp $0 0 siteRuntimeUninstallDone siteRuntimeUninstallFailed siteRuntimeUninstallFailed

siteRuntimeUninstallFailed:
  IfSilent siteRuntimeUninstallFailedSilent siteRuntimeUninstallFailedInteractive
siteRuntimeUninstallFailedInteractive:
  MessageBox MB_ICONSTOP|MB_OK "Tenvik could not safely remove its local site service (exit code $0). Protected data has not been purged. Resolve the service issue before retrying uninstall."
siteRuntimeUninstallFailedSilent:
  Abort

siteRuntimeUninstallDone:
!macroend
