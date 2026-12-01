// UI strings for this feature (English). Keys must be unique across the app;
// prefix them with "skillInstall". Merged into the catalog by src/i18n/en.ts.
export const messages = {
  skillInstallTitle: "Install skills",
  skillInstallBackToCatalog: "Back to skills",
  skillInstallSteps: "Installation steps",
  skillInstallStepSource: "Source",
  skillInstallStepInspect: "Inspect",
  skillInstallStepHarnesses: "Harnesses",
  skillInstallStepReview: "Review",
  skillInstallStepDone: "Done",

  // Step 1: Source
  skillInstallSourceHeading: "Choose a skill source",
  skillInstallSourceDescription:
    "Install skills from a GitHub repository or a folder on this machine. Nothing is written until you review the plan.",
  skillInstallSourceTabs: "Skill source type",
  skillInstallTabGithub: "GitHub",
  skillInstallTabLocal: "Local folder",
  skillInstallGithubLabel: "Repository or URL",
  skillInstallGithubPlaceholder:
    "owner/repo or https://github.com/owner/repo/tree/main/skills",
  skillInstallGithubHint:
    "Supports owner/repo, owner/repo@ref, GitHub repository or tree URLs, and git@github.com:owner/repo.git.",
  skillInstallGithubRequired:
    "Enter a GitHub repository (owner/repo) or GitHub URL.",
  skillInstallGithubInvalid:
    "Enter a valid GitHub repository such as owner/repo, owner/repo@ref, or a https://github.com/owner/repo URL.",
  skillInstallLocalLabel: "Folder path",
  skillInstallLocalPlaceholder: "/path/to/skills or ~/skills/my-skill",
  skillInstallLocalHint:
    "Enter the absolute path to a skill folder or a parent directory containing skills.",
  skillInstallLocalRequired: "Enter a local folder path.",
  skillInstallLocalInvalidChars: "The folder path contains invalid characters.",
  skillInstallLocalMustBeAbsolute:
    "Enter an absolute folder path starting with / or ~/.",
  skillInstallLocalModeLegend: "Install mode",
  skillInstallModeCopy: "Copy",
  skillInstallModeCopyDescription:
    "Copy the skill into Agent Hub's managed store so it stays self-contained.",
  skillInstallModeLink: "Link — for developing your own skill",
  skillInstallModeLinkDescription:
    "Link directly to this folder so your edits take effect immediately without reinstalling.",
  skillInstallInspectAction: "Inspect source",
  skillInstallInspectingGithub: "Inspecting GitHub repository…",
  skillInstallInspectingLocal: "Inspecting local folder…",

  // Step 1 errors
  skillInstallErrorGitMissingTitle: "Git is required",
  skillInstallErrorTimeoutTitle: "Repository inspection timed out",
  skillInstallErrorRepoTitle: "Could not access GitHub repository",
  skillInstallErrorRepoNotFoundTitle: "Repository not found",
  skillInstallErrorLocalTitle: "Could not read local folder",
  skillInstallErrorLocalNotFoundTitle: "Folder not found",
  skillInstallErrorValidationGithubTitle: "Invalid GitHub source",
  skillInstallErrorValidationLocalTitle: "Invalid folder path",
  skillInstallErrorForbiddenTitle: "Folder path is not allowed",
  skillInstallErrorGenericTitle: "Could not inspect skill source",
  skillInstallErrorGenericDescription:
    "Check the source details and try again.",

  // Step 2: Inspect
  skillInstallInspectHeading: "Select skills to install",
  skillInstallScriptsWarning:
    "Skills can contain scripts. Agent Hub never runs them, but review what you install.",
  skillInstallSourceSummaryGithub: "GitHub source",
  skillInstallSourceSummaryLocal: "Local folder",
  skillInstallCommitLabel: "Commit",
  skillInstallSubpathLabel: "Subpath",
  skillInstallModeBadgeCopy: "Mode: Copy",
  skillInstallModeBadgeLink: "Mode: Link",
  skillInstallNoSkillsTitle: "No skills found in this source",
  skillInstallNoSkillsDescription:
    "No directories containing a SKILL.md file were discovered. Go back to check the repository, subpath, or folder.",
  skillInstallCatalogWarning:
    "Could not load existing skills to check for name conflicts. Conflicts will still be checked before applying.",
  skillInstallSelectAll: "Select all",
  skillInstallDeselectAll: "Clear selection",
  skillInstallSelectionCount: "{selected} of {total} selectable skills chosen",
  skillInstallNoSelectableSkills:
    "No valid, conflict-free skills are available to install from this source.",
  skillInstallNoDescription: "No description provided in SKILL.md.",
  skillInstallFilesHeading: "Files ({count})",
  skillInstallFilesShowAll: "Show all {count} files",
  skillInstallFilesShowFewer: "Show fewer files",
  skillInstallInvalidBadge: "Invalid",
  skillInstallWarningBadge: "Warning",
  skillInstallInvalidMissingManifest:
    "Missing or unreadable SKILL.md manifest.",
  skillInstallInvalidName:
    "Skill name is invalid or reserved and cannot be installed.",
  skillInstallConflictManaged:
    "Already installed and managed by Agent Hub. Remove or update the existing skill instead of overwriting it.",
  skillInstallConflictExternal:
    "A skill with this name already exists in {harnesses}. Agent Hub will not overwrite existing skills.",
  skillInstallConflictExisting:
    "A skill with this name already exists. Agent Hub will not overwrite existing skills.",
  skillInstallConflictDuplicate:
    "Multiple skills with this name were found in the same source.",
  skillInstallDiagnosticsHeading: "Diagnostics",
  skillInstallSeverityError: "Error",
  skillInstallSeverityWarning: "Warning",
  skillInstallSeverityInfo: "Info",

  // Step 3: Harnesses
  skillInstallHarnessesHeading: "Choose coding tools",
  skillInstallHarnessesDescription:
    "Detected tools are preselected. Choose where to enable the selected skills.",
  skillInstallHarnessesLoadErrorTitle: "Could not load coding tools",
  skillInstallHarnessesLoadErrorDescription:
    "Try loading the detected coding tools again.",
  skillInstallHarnessesEmptyTitle: "No coding tools available",
  skillInstallHarnessesEmptyDescription:
    "No coding tool adapters are registered.",
  skillInstallHarnessNotInstalled:
    "Not detected on this machine. Install it first to enable skills here.",
  skillInstallHarnessUnsupported:
    "This coding tool does not support skill installation.",
  skillInstallHarnessDocs: "Installation docs for {harness}",
  skillInstallHarnessSelectHint: "Select at least one coding tool to continue.",
  skillInstallSummaryHeading: "Installation summary",
  skillInstallSummarySkills: "Skills",
  skillInstallReviewAction: "Review changes",
  skillInstallPlanning: "Preparing installation plan…",
  skillInstallPlanExpiredTitle: "Inspected source expired",
  skillInstallPlanExpiredDescription:
    "The staged source is no longer available. Go back to Step 1 to inspect it again.",
  skillInstallPlanErrorTitle: "Could not prepare installation plan",
  skillInstallPlanErrorDescription:
    "Try preparing the installation plan again.",
  skillInstallReturnToSource: "Back to source",

  // Step 4: Review
  skillInstallReviewHeading: "Review installation plan",
  skillInstallReviewDescription:
    "Check every file change and diff in the review dialog before applying.",
  skillInstallOpenReview: "Open change review",

  // Step 5: Done
  skillInstallDoneHeading: "Skills installed",
  skillInstallDoneDescription:
    "Your selected skills were installed and a backup was created.",
  skillInstallDoneSkillsLabel: "Installed skills",
  skillInstallDoneHarnessesLabel: "Enabled in",
  skillInstallDoneSourceLabel: "Source",
  skillInstallDoneBackupLabel: "Backup",
  skillInstallDoneFileChangedSingle: "1 file change applied",
  skillInstallDoneFilesChanged: "{count} file changes applied",
  skillInstallDoneGoToCatalog: "View skills catalog",
  skillInstallDoneInstallMore: "Install more skills",
  skillInstallDoneViewBackups: "View backups",

  // Shared navigation
  skillInstallBack: "Back",
  skillInstallContinue: "Continue",
} as const;
