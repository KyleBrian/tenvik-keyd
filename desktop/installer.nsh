!macro customInstall
  ; The Tenvik Windows installer also installs the local RouterOS execution
  ; service. The service keeps its own tenant-scoped identity and DPAPI
  ; credential store; it is not a second customer-facing application.
  IfFileExists "$INSTDIR\resources\site-runtime\install.ps1" 0 siteRuntimeMissing
  ExecWait '"$WINDIR\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\resources\site-runtime\install.ps1" -PackagePath "$INSTDIR\resources\site-runtime\payload" -Upgrade' $0
  IntCmp $0 0 siteRuntimeInstalled siteRuntimeInstallFailed siteRuntimeInstallFailed

siteRuntimeMissing:
  MessageBox MB_ICONSTOP|MB_OK "Tenvik could not find its bundled site runtime. Setup has been stopped."
  Abort

siteRuntimeInstallFailed:
  MessageBox MB_ICONSTOP|MB_OK "Tenvik could not install or upgrade its local site service (exit code $0). No successful installation is claimed. Review the Windows service and installer logs, then run the Tenvik installer again."
  Abort

siteRuntimeInstalled:
!macroend

!macro customUnInstall
  ; Remove the service and application binaries, but preserve protected
  ; ProgramData settings and secrets for an intentional reinstall/recovery.
  IfFileExists "$INSTDIR\resources\site-runtime\uninstall.ps1" 0 siteRuntimeUninstallDone
  ExecWait '"$WINDIR\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\resources\site-runtime\uninstall.ps1"' $0
  IntCmp $0 0 siteRuntimeUninstallDone siteRuntimeUninstallFailed siteRuntimeUninstallFailed

siteRuntimeUninstallFailed:
  MessageBox MB_ICONSTOP|MB_OK "Tenvik could not safely remove its local site service (exit code $0). Protected data has not been purged. Resolve the service issue before retrying uninstall."
  Abort

siteRuntimeUninstallDone:
!macroend
