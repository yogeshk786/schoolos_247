/*
 * Who may do what. Roles and permissions are decided here and nowhere else.
 * "staff" is office staff.
 */
import { ApiError } from "./util.js";

export const ROLES = ["owner", "principal", "staff", "teacher"];

const PERMISSIONS = {
  setup: ["owner"], // school profile and staff logins
  structure: ["owner", "principal"], // classes, sections, subjects
  fees: ["owner"], // fee structure, billing, cancelling receipts
  message: ["owner", "principal"], // sending anything to parents
  import: ["owner", "principal"],
  audit: ["owner", "principal"],
  leave: ["owner", "principal", "staff"], // approving or refusing leave
  invite: ["owner", "principal", "staff"], // giving a checked guardian a sign-up code
  academics: ["owner", "principal"], // creating exams, publishing results, correcting published marks
  team: ["owner", "principal"], // staff attendance and answering staff leave
  employee: ["principal", "staff", "teacher"], // has their own leave and salary slips to look at
  expenses: ["owner", "principal", "staff"], // writing down what the school spends
  store: ["owner", "principal", "staff"], // taking store orders and handing them over
  tests: ["owner", "principal", "teacher"], // setting online tests (a teacher only for their own classes)
};

export const allowed = (role) => Object.fromEntries(Object.entries(PERMISSIONS).map(([k, roles]) => [k, roles.includes(role)]));

export const can = (permission) => (req, _res, next) =>
  next(PERMISSIONS[permission].includes(req.user.role) ? undefined : new ApiError(403, "You do not have permission to do this."));

/* Teachers are refused everything that is not listed here, so a new route is closed to them until someone opens it. */
const TEACHER_ROUTES = [/^GET \/me$/, /^GET \/events$/, /^GET \/live$/, /^GET \/lists$/, /^GET \/seating(\/plans\/\d+)?$/, /^(GET|POST) \/quizzes$/, /^(GET|PUT) \/quizzes\/\d+$/, /^POST \/quizzes\/\d+\/(publish|close|delete)$/, /^(GET|POST) \/threads$/, /^GET \/threads\/(waiting|\d+)$/, /^POST \/threads\/\d+\/(messages|close)$/, /^GET \/exams\/\d+\/analysis$/, /^GET \/staff\/me$/, /^(GET|POST) \/staff\/leave$/, /^POST \/staff\/leave\/\d+\/cancel$/, /^GET \/timetable(\/mine)?$/, /^GET \/syllabus(\/overview|\/classes)?$/, /^POST \/syllabus\/topics$/, /^PUT \/syllabus\/topics\/\d+$/, /^POST \/syllabus\/topics\/\d+\/(delete|done)$/, /^POST \/me\/password$/, /^GET \/streak$/, /^GET \/students$/, /^GET \/attendance$/, /^POST \/attendance$/, /^GET \/homework$/, /^POST \/homework$/,
  /^POST \/homework\/\d+\/withdraw$/, /^GET \/exams$/, /^GET \/final$/, /^GET \/exams\/pending$/, /^GET \/exams\/\d+\/report-cards$/, /^GET \/exams\/\d+\/schedule$/, /^GET \/exams\/\d+\/hall-tickets$/, /^GET \/exams\/\d+$/, /^PUT \/exams\/\d+\/marks$/,
  /^GET \/attendance\/report$/, /^GET \/leave$/, /^POST \/leave\/\d+\/decide$/, /^GET \/files$/, /^POST \/files$/, /^GET \/files\/\d+$/, /^POST \/files\/\d+\/delete$/];
/* For a route that is open to several roles and does more for some of them. */
can.is = (user, permission) => PERMISSIONS[permission].includes(user.role);

export const teacherGate = (req, _res, next) =>
  next(req.user.role !== "teacher" || TEACHER_ROUTES.some((r) => r.test(`${req.method} ${req.path.replace(/\/+$/, "")}`))
    ? undefined : new ApiError(403, "Teachers cannot open this."));

/* The classes a teacher is assigned to. An empty section means every section of that class. */
export async function teaches(q, user) {
  const rows = await q("SELECT cls, section FROM teacher_classes WHERE user_id = $1 AND school_id = $2", [user.id, user.school_id]);
  return (student) => rows.some((r) => r.cls === student.cls && (!r.section || r.section === student.section));
}

export async function audit(q, user, action, entity, entityId = null, detail = {}) {
  await q("INSERT INTO audit_events (school_id, user_id, action, entity, entity_id, detail) VALUES ($1,$2,$3,$4,$5,$6)",
    [user.school_id, user.id, action, entity, entityId, JSON.stringify(detail).slice(0, 2000)]);
}
