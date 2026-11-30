import { apiRoutes, type BackupSummary } from "@agent-hub/contracts";
import { redactText } from "@agent-hub/core";
import type { Hono } from "hono";
import type { ServerServices } from "../services.js";

function toBackupDto(backup: BackupSummary): BackupSummary {
  return { ...backup, reason: redactText(backup.reason, []) };
}

export function mountBackupRoutes(
  app: Hono,
  { backups, plans }: ServerServices,
): void {
  app.get(apiRoutes.listBackups.path, async (c) =>
    c.json((await backups.list()).map(toBackupDto)),
  );
  app.get(apiRoutes.getBackup.path, async (c) =>
    c.json(toBackupDto(await backups.get(c.req.param("id")))),
  );
  app.post(apiRoutes.planBackupRestore.path, async (c) =>
    c.json(await plans.toDto(await backups.planRestore(c.req.param("id")))),
  );
}
