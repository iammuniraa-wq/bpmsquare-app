import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

// The profile photo is self-supplied. If it could reach face match, anyone could enrol somebody else's face and have
// them punch (design §3.2). These files must never import the face-match code, and the kiosk/punch code must never
// read the photo table.
const ROOT = path.resolve(__dirname, "../../..");
const read = (p: string) => readFileSync(path.join(ROOT, p), "utf8");
const PHOTO_FILES = ["src/lib/wfm/profilePhoto.ts", "src/app/api/wfm/employees/[id]/photo/route.ts"];
const FACE_IMPORT = /from\s+["'](?:@\/lib\/wfm\/face[^"']*|\.\/face[^"']*)["']/;

describe("profile photo stays apart from face match", () => {
  it.each(PHOTO_FILES)("%s does not import lib/wfm/face*", (f) => {
    expect(FACE_IMPORT.test(read(f))).toBe(false);
  });

  it.each(["src/lib/wfm/face.ts", "src/lib/wfm/faceEnrollment.ts", "src/app/api/wfm/face/enrollments/route.ts"])(
    "%s never reads wfm_employee_photos", (f) => {
      expect(read(f).includes("wfm_employee_photos")).toBe(false);
    },
  );

  it("no kiosk, punch, presence or face route reads the photo table", () => {
    const walk = (dir: string): string[] => readdirSync(path.join(ROOT, dir)).flatMap((n) => {
      const rel = `${dir}/${n}`;
      return statSync(path.join(ROOT, rel)).isDirectory() ? walk(rel) : /\.tsx?$/.test(n) ? [rel] : [];
    });
    const files = ["kiosk", "punch", "presence", "face"].flatMap((d) => walk(`src/app/api/wfm/${d}`));
    expect(files.length).toBeGreaterThan(0);
    expect(files.filter((f) => read(f).includes("wfm_employee_photos") || read(f).includes("profilePhoto"))).toEqual([]);
  });
});
