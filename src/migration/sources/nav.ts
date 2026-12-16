import type { BridgePack } from "../contract";
import { navPack } from "./navPack";

// NAV 2009 to 2018: tables are [<Company>$<Table>]. The company list has no currency: it sits in a table of each company (General Ledger Setup),
// which one fixed statement cannot reach. The rows carry the company currency wherever Currency Code is empty.
export const nav: BridgePack = navPack("nav", ["plain", "app"], "SELECT c.[Name] AS code, c.[Name] AS name, CAST(NULL AS nvarchar(10)) AS currency FROM [Company] c");
