// UI strings for this feature (English). Keys must be unique across the app;
// prefix them with "backups". Merged into the catalog by src/i18n/en.ts.
export const messages = {
  backupsIntro:
    "Automatic snapshots of your configuration files taken before every applied change.",
  backupsListHeading: "Backups",
  backupsListLabel: "Backup history",
  backupsDetailHeading: "Backup details",
  backupsAffectedFilesHeading: "Affected files",
  backupsNoFiles: "No files were recorded in this backup.",
  backupsDefaultReason: "Automatic backup",
  backupsSingleFileCount: "1 file",
  backupsMultipleFilesCount: "{count} files",
  backupsMoreFiles: "+{count} more",
  backupsFieldId: "Backup ID",
  backupsFieldCreated: "Created",
  backupsFieldPlan: "Change plan",
  backupsKindFile: "File",
  backupsKindSymlink: "Symbolic link",
  backupsKindDir: "Directory",
  backupsStatusExisted: "Saved snapshot",
  backupsStatusCreated: "Created by change",
  backupsRestore: "Restore",
  backupsRestoring: "Preparing restore…",
  backupsRestoreHint:
    "You will review the exact file changes before anything is restored.",
  backupsEmptyTitle: "No backups yet",
  backupsEmptyDescription:
    "Backups are automatic snapshots of your configuration files created before every change is applied. Once you install, toggle, or edit a skill or MCP server, a backup will appear here so you can restore it anytime.",
  backupsErrorTitle: "Could not load backups",
  backupsErrorDescription:
    "Agent Hub could not read your backup history. Try again.",
  backupsPlanErrorTitle: "Could not prepare restore plan",
  backupsPlanErrorFallback:
    "The restore plan for this backup could not be prepared. Try again.",
  backupsDismissError: "Dismiss error",
  backupsMissingTitle: "Backup not found",
  backupsMissingDescription:
    "Backup “{id}” is not in your backup history. It may have been pruned or removed.",
  backupsDismissNotice: "Dismiss notice",
} as const;
