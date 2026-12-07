// The golden course for the 0.8 tests: a hand-made course (the reference trainer's content.js)
// for a history exam, written on 2026-12-07. It quotes a teacher's worksheets word for word, so it
// is not in this repository: it is read from a copy next to this file (course-gp.content.js,
// ignored by git) or from the reference trainer's own folder. Without either, the tests that need
// it say so and skip.
const fs = require("fs");
const os = require("os");
const path = require("path");
const vm = require("vm");

const PLACES = [path.join(__dirname, "course-gp.content.js"), path.join(os.homedir(), "code", "history", "public", "content.js")];

function goldenCourse() {
  const file = PLACES.find((f) => fs.existsSync(f));
  if (!file) return null;
  const w = {};
  vm.runInNewContext(fs.readFileSync(file, "utf8"), { window: w });
  return JSON.parse(JSON.stringify(w.GP)); // out of the other context, as plain data
}

module.exports = { goldenCourse, PLACES };
