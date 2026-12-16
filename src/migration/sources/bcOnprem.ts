import type { BridgePack } from "../contract";
import { navPack } from "./navPack";

// Business Central on-premises: versions 13 and 14 name tables like NAV, from version 15 the id of the Base Application follows the table name.
// Fields that extensions added sit in companion tables and are not read (see the report of package E).
export const bcOnprem: BridgePack = navPack(
  "bc_onprem",
  ["app", "plain"],
  "SELECT c.[Name] AS code, COALESCE(NULLIF(c.[Display Name], N''), c.[Name]) AS name, CAST(NULL AS nvarchar(10)) AS currency FROM [Company] c",
);
