// The shared pre-check every Excel file passes before a parser opens it (a hostile file must not take the server down).
export { OfficeFileError, safeXlsx } from "@/lib/files/officeGuard";
