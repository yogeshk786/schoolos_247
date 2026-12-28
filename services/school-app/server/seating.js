/* Exam seating. The school describes its rooms once: rows, desks in a row, seats at a desk, where the door is and which desks are missing.
   A plan then seats every student of the chosen exams so that classmates are not beside, or directly behind, one another.
   Each seat is known by the student's enrolment number, which is also on the hall ticket. */
import { ApiError, bad, text, whole, oneOf } from "./util.js";
import { can, audit, teaches } from "./access.js";

const one = async (q, sql, params) => (await q(sql, params))[0];
const byName = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true });
/* Row A is the front row. Seats are counted from the left as the room is drawn, facing the board. */
export const seatName = (row, pos) => `${String.fromCharCode(64 + row)}${pos}`;
const deskOf = (room, pos) => Math.ceil(pos / room.per_desk);

/* Every seat that can be used in a room, front row first. */
export function seatsIn(room) {
  const missing = new Set(JSON.parse(room.missing || "[]"));
  const out = [];
  for (let row = 1; row <= room.rows; row++) for (let pos = 1; pos <= room.cols * room.per_desk; pos++) if (!missing.has(`${row}-${deskOf(room, pos)}`)) out.push({ row, pos });
  return out;
}

/* Seats students so that nobody has a classmate on the left, on the right, in front or behind, as far as the numbers allow.
   First each seat takes the class with the most students still to seat, leaving out the classes of the neighbours already placed;
   when only a neighbour's class is left and there are seats to spare, the seat is left empty. Then any classmates still together are
   parted by changing places with someone elsewhere, for as long as that helps. Sections of a class sit the same paper, so they count as one class. */
export function arrange(students, rooms) {
  const queues = new Map();
  for (const s of [...students].sort((a, b) => byName(a.enrolment_no, b.enrolment_no) || a.id - b.id)) queues.set(s.cls, [...(queues.get(s.cls) || []), s]);
  const seats = rooms.flatMap((r) => seatsIn(r).map((s) => ({ room_id: r.id, ...s, key: `${r.id}|${s.row}|${s.pos}` })));
  let spare = seats.length - students.length;
  if (spare < 0) throw bad(`There are ${students.length} students and only ${seats.length} seats. Choose another room as well.`);

  const left = new Map([...queues].map(([cls, list]) => [cls, list.length]));
  const at = new Map(); // seat to class
  const near = (s) => [[0, -1, 3], [0, 1, 3], [-1, 0, 2], [1, 0, 2]].map(([r, p, weight]) => [at.get(`${s.room_id}|${s.row + r}|${s.pos + p}`), weight]);
  const biggest = (avoid) => [...left].filter(([cls, n]) => n > 0 && !avoid.includes(cls)).sort((a, b) => b[1] - a[1] || byName(a[0], b[0]))[0]?.[0];
  for (const s of seats) {
    const [beside, , front] = near(s).map(([cls]) => cls);
    let pick = biggest([beside, front]);
    if (!pick && spare > 0) { spare--; continue; }
    pick ||= biggest([beside]) || biggest([]);
    if (!pick) break;
    at.set(s.key, pick);
    left.set(pick, left.get(pick) - 1);
  }

  // Beside a classmate is worse than behind one. A swap is kept only if it leaves fewer classmates together.
  // Thousands of students mostly from one class cannot be parted however long it tries, so it stops after three seconds.
  const stop = Date.now() + 3000;
  const cost = (s) => (at.has(s.key) ? near(s).reduce((t, [cls, weight]) => t + (cls === at.get(s.key) ? weight : 0), 0) : 0);
  const swap = (a, b) => { const [x, y] = [at.get(a.key), at.get(b.key)]; for (const [s, cls] of [[a, y], [b, x]]) if (cls === undefined) at.delete(s.key); else at.set(s.key, cls); };
  for (let round = 0, better = true; better && round < 30; round++) {
    better = false;
    for (const a of seats) {
      if (!cost(a)) continue;
      if (Date.now() > stop) { better = false; break; }
      let best = null;
      for (const b of seats) {
        if (at.get(a.key) === at.get(b.key)) continue;
        const now = cost(a) + cost(b);
        swap(a, b);
        const gain = now - cost(a) - cost(b);
        swap(a, b);
        if (gain > (best?.gain || 0)) best = { b, gain };
      }
      if (best) { swap(a, best.b); better = true; }
    }
  }
  // Within a class, enrolment numbers run in order from the front of the first room, so a seat is easy to find.
  return seats.filter((s) => at.has(s.key)).map(({ room_id, row, pos, key }) => ({ room_id, row, pos, student: queues.get(at.get(key)).shift() }));
}

/* How many pairs of classmates still sit side by side, or one behind the other. */
export function clashes(seats) {
  const at = new Map(seats.map((s) => [`${s.room_id}|${s.row}-${s.pos}`, s.cls]));
  let beside = 0;
  let behind = 0;
  for (const s of seats) {
    if (at.get(`${s.room_id}|${s.row}-${s.pos + 1}`) === s.cls) beside++;
    if (at.get(`${s.room_id}|${s.row + 1}-${s.pos}`) === s.cls) behind++;
  }
  return { beside, behind };
}

/* Where students sit in an exam, for hall tickets and the parent app: (examId, studentId) gives { room, seat }. */
export async function seatFinder(q, schoolId, examIds) {
  const rows = examIds.length ? await q(`SELECT x.exam_id, s.student_id, r.name, s.row_no, s.pos FROM seating_seats s JOIN seating_exams x ON x.plan_id = s.plan_id
    JOIN seating_plan_rooms r ON r.plan_id = s.plan_id AND r.room_id = s.room_id WHERE s.school_id=$1 AND x.exam_id = ANY($2::int[])`, [schoolId, examIds]) : [];
  const by = new Map(rows.map((r) => [`${r.exam_id}|${r.student_id}`, { room: r.name, seat: seatName(r.row_no, r.pos) }]));
  return (examId, studentId) => by.get(`${examId}|${studentId}`) || null;
}

export function seatingRoutes(api, { db }) {
  const roomBody = (b) => {
    const room = { name: text(b.name, "Room name", { max: 40 }), rows: whole(b.rows, "Rows", { min: 1, max: 15 }), cols: whole(b.cols, "Desks in a row", { min: 1, max: 12 }),
      per_desk: whole(b.per_desk || 1, "Seats at a desk", { min: 1, max: 3 }), door: oneOf(b.door || "right", ["left", "right"], "Door") };
    const missing = [...new Set((Array.isArray(b.missing) ? b.missing : []).map(String))].filter((k) => {
      const [row, desk] = k.split("-").map(Number);
      return /^\d+-\d+$/.test(k) && row >= 1 && row <= room.rows && desk >= 1 && desk <= room.cols;
    });
    if (missing.length >= room.rows * room.cols) throw bad("A room needs at least one desk.");
    return { ...room, missing: JSON.stringify(missing) };
  };
  const roomShape = (r) => ({ id: r.id, name: r.name, rows: r.rows, cols: r.cols, per_desk: r.per_desk, door: r.door, missing: JSON.parse(r.missing), seats: seatsIn(r).length });
  const studentsFor = async (q, schoolId, exams) => {
    const found = new Map();
    for (const e of exams) {
      for (const s of await q("SELECT id, name, cls, section, enrolment_no FROM students WHERE school_id=$1 AND cls=$2 AND ($3 = '' OR section=$3) AND active", [schoolId, e.cls, e.section])) found.set(s.id, s);
    }
    return [...found.values()];
  };
  const place = async (q, schoolId, planId, students, rooms) => {
    await q("DELETE FROM seating_seats WHERE plan_id=$1", [planId]);
    const placed = arrange(students, rooms);
    // One statement for the whole room list, so seating a few hundred students is quick.
    await q(`INSERT INTO seating_seats (school_id, plan_id, room_id, row_no, pos, student_id)
      SELECT $1::int, $2::int, * FROM unnest($3::int[], $4::int[], $5::int[], $6::int[])`, [schoolId, planId, placed.map((p) => p.room_id), placed.map((p) => p.row), placed.map((p) => p.pos), placed.map((p) => p.student.id)]);
    return placed.length;
  };
  const planOf = async (q, req) => {
    const plan = await one(q, "SELECT id, title, created_at FROM seating_plans WHERE id=$1 AND school_id=$2", [whole(req.params.id, "Seating plan", { min: 1 }), req.user.school_id]);
    if (!plan) throw new ApiError(404, "That seating plan was not found.");
    return plan;
  };
  const examsOf = (q, planId) => q("SELECT e.id, e.name, e.cls, e.section, e.date FROM seating_exams x JOIN exams e ON e.id = x.exam_id WHERE x.plan_id=$1 ORDER BY e.cls, e.section", [planId]);
  const roomsOf = (q, planId) => q("SELECT room_id AS id, name, rows, cols, per_desk, door, missing FROM seating_plan_rooms WHERE plan_id=$1 ORDER BY seq", [planId]);

  /* The rooms, the plans made so far, and the exams that do not have a plan yet. */
  api.get("/seating", async (req, res) => {
    const school = req.user.school_id;
    const plans = await db.query("SELECT p.id, p.title, p.created_at, (SELECT count(*)::int FROM seating_seats s WHERE s.plan_id = p.id) AS students FROM seating_plans p WHERE p.school_id=$1 ORDER BY p.id DESC", [school]);
    const used = await db.query("SELECT x.plan_id, e.cls, e.section, e.date FROM seating_exams x JOIN exams e ON e.id = x.exam_id WHERE x.school_id=$1", [school]);
    const rooms = await db.query("SELECT plan_id, name FROM seating_plan_rooms WHERE school_id=$1 ORDER BY seq", [school]);
    const exams = await db.query(`SELECT e.id, e.name, e.cls, e.section, e.date, (SELECT count(*)::int FROM students s WHERE s.school_id = e.school_id AND s.active AND s.cls = e.cls AND (e.section = '' OR s.section = e.section)) AS students
      FROM exams e WHERE e.school_id=$1 AND NOT EXISTS (SELECT 1 FROM seating_exams x WHERE x.exam_id = e.id) ORDER BY e.date DESC, e.name, e.cls, e.section LIMIT 200`, [school]);
    res.json({
      edit: can.is(req.user, "academics"),
      rooms: (await db.query("SELECT * FROM exam_rooms WHERE school_id=$1 AND active ORDER BY name", [school])).sort((a, b) => byName(a.name, b.name)).map(roomShape),
      plans: plans.map((p) => ({ ...p, date: used.find((u) => u.plan_id === p.id)?.date || "", classes: used.filter((u) => u.plan_id === p.id).map((u) => u.cls + (u.section && `-${u.section}`)).sort(byName), rooms: rooms.filter((r) => r.plan_id === p.id).map((r) => r.name) })),
      exams,
    });
  });

  /* ---------- rooms ---------- */
  api.post("/seating/rooms", can("academics"), async (req, res) => {
    const r = roomBody(req.body);
    if (await one(db.query, "SELECT 1 FROM exam_rooms WHERE school_id=$1 AND active AND lower(name)=lower($2)", [req.user.school_id, r.name])) throw new ApiError(409, "There is already a room with that name.");
    const { id } = await one(db.query, "INSERT INTO exam_rooms (school_id, name, rows, cols, per_desk, door, missing) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id", [req.user.school_id, r.name, r.rows, r.cols, r.per_desk, r.door, r.missing]);
    await audit(db.query, req.user, "seating.room_saved", "room", id, { name: r.name });
    res.json({ ok: true, id });
  });
  api.put("/seating/rooms/:id", can("academics"), async (req, res) => {
    const id = whole(req.params.id, "Room", { min: 1 });
    const r = roomBody(req.body);
    if (await one(db.query, "SELECT 1 FROM exam_rooms WHERE school_id=$1 AND active AND lower(name)=lower($2) AND id<>$3", [req.user.school_id, r.name, id])) throw new ApiError(409, "There is already a room with that name.");
    const rows = await db.query("UPDATE exam_rooms SET name=$1, rows=$2, cols=$3, per_desk=$4, door=$5, missing=$6 WHERE id=$7 AND school_id=$8 AND active RETURNING id", [r.name, r.rows, r.cols, r.per_desk, r.door, r.missing, id, req.user.school_id]);
    if (!rows.length) throw new ApiError(404, "That room was not found.");
    await audit(db.query, req.user, "seating.room_saved", "room", id, { name: r.name });
    res.json({ ok: true });
  });
  /* A room taken out of use stays in the plans already made with it. */
  api.post("/seating/rooms/:id/delete", can("academics"), async (req, res) => {
    const rows = await db.query("UPDATE exam_rooms SET active=FALSE WHERE id=$1 AND school_id=$2 AND active RETURNING id", [whole(req.params.id, "Room", { min: 1 }), req.user.school_id]);
    if (!rows.length) throw new ApiError(404, "That room was not found.");
    res.json({ ok: true });
  });

  /* ---------- plans ---------- */
  api.post("/seating/plans", can("academics"), async (req, res) => {
    const school = req.user.school_id;
    const ids = (list, label) => {
      const out = [...new Set((Array.isArray(list) ? list : []).map((v) => whole(v, label, { min: 1 })))];
      if (!out.length || out.length > 60) throw bad(`Choose at least one ${label.toLowerCase()}.`);
      return out;
    };
    const examIds = ids(req.body.exam_ids, "Class");
    const roomIds = ids(req.body.room_ids, "Room");
    const made = await db.tx(async (q) => {
      // The school row is locked, so pressing the button twice cannot make two plans.
      await q("SELECT id FROM schools WHERE id=$1 FOR UPDATE", [school]);
      const exams = await q("SELECT id, name, cls, section FROM exams WHERE school_id=$1 AND id = ANY($2::int[])", [school, examIds]);
      if (exams.length !== examIds.length) throw new ApiError(404, "One of these exams was not found.");
      if (await one(q, "SELECT 1 FROM seating_exams WHERE exam_id = ANY($1::int[])", [examIds])) throw new ApiError(409, "One of these classes already has a seating plan for this exam. Delete that plan first.");
      const found = await q("SELECT * FROM exam_rooms WHERE school_id=$1 AND active AND id = ANY($2::int[])", [school, roomIds]);
      if (found.length !== roomIds.length) throw new ApiError(404, "One of these rooms was not found.");
      const rooms = roomIds.map((id) => found.find((r) => r.id === id));
      const students = await studentsFor(q, school, exams);
      if (!students.length) throw bad("There are no students in these classes.");
      const plan = await one(q, "INSERT INTO seating_plans (school_id, title, created_by) VALUES ($1,$2,$3) RETURNING id", [school, text(req.body.title || exams[0].name, "Name", { max: 80 }), req.user.id]);
      for (const e of exams) await q("INSERT INTO seating_exams (school_id, plan_id, exam_id) VALUES ($1,$2,$3)", [school, plan.id, e.id]);
      // The room is kept as it was on the day, so changing a room later does not move anyone already seated.
      for (const [i, r] of rooms.entries()) await q("INSERT INTO seating_plan_rooms (school_id, plan_id, room_id, seq, name, rows, cols, per_desk, door, missing) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)", [school, plan.id, r.id, i, r.name, r.rows, r.cols, r.per_desk, r.door, r.missing]);
      const seated = await place(q, school, plan.id, students, rooms);
      await audit(q, req.user, "seating.plan_made", "seating_plan", plan.id, { exam: exams[0].name, students: seated });
      return { id: plan.id, seated };
    });
    res.json({ ok: true, ...made });
  });
  /* One plan, room by room. A teacher sees every seat's enrolment number and class, and the names of their own students. */
  api.get("/seating/plans/:id", async (req, res) => {
    const plan = await planOf(db.query, req);
    const mine = req.user.role === "teacher" ? await teaches(db.query, req.user) : () => true;
    const exams = await examsOf(db.query, plan.id);
    const seats = await db.query(`SELECT s.room_id, s.row_no AS row, s.pos, st.id AS student_id, st.name, st.enrolment_no, st.cls, st.section, st.photo_id FROM seating_seats s JOIN students st ON st.id = s.student_id
      WHERE s.plan_id=$1 ORDER BY s.room_id, s.row_no, s.pos`, [plan.id]);
    const seated = new Set(seats.map((s) => s.student_id));
    const now = await studentsFor(db.query, req.user.school_id, exams);
    res.json({
      ...plan, edit: can.is(req.user, "academics"), exams, clashes: clashes(seats),
      // Students who joined the class after the plan was made have no seat yet.
      unseated: now.filter((s) => !seated.has(s.id)).length,
      rooms: (await roomsOf(db.query, plan.id)).map((r) => ({ ...roomShape(r), taken: seats.filter((s) => s.room_id === r.id).map(({ room_id: _, ...s }) => ({ ...s, seat: seatName(s.row, s.pos), ...(mine(s) ? {} : { name: "", photo_id: null }) })) })),
    });
  });
  /* Seats everyone afresh in the same rooms: after new students join, or to undo changes made by hand. */
  api.post("/seating/plans/:id/arrange", can("academics"), async (req, res) => {
    const seated = await db.tx(async (q) => {
      await q("SELECT id FROM schools WHERE id=$1 FOR UPDATE", [req.user.school_id]);
      const plan = await planOf(q, req);
      const n = await place(q, req.user.school_id, plan.id, await studentsFor(q, req.user.school_id, await examsOf(q, plan.id)), await roomsOf(q, plan.id));
      await audit(q, req.user, "seating.plan_changed", "seating_plan", plan.id, { arranged: n });
      return n;
    });
    res.json({ ok: true, seated });
  });
  /* Moves a student to an empty seat, or lets two students change places. from and to: { room_id, row, pos }. */
  api.post("/seating/plans/:id/move", can("academics"), async (req, res) => {
    await db.tx(async (q) => {
      await q("SELECT id FROM schools WHERE id=$1 FOR UPDATE", [req.user.school_id]);
      const plan = await planOf(q, req);
      const rooms = await roomsOf(q, plan.id);
      const seat = async (v, label) => {
        const at = { room_id: whole(v?.room_id, label, { min: 1 }), row: whole(v?.row, label, { min: 1 }), pos: whole(v?.pos, label, { min: 1 }) };
        const room = rooms.find((r) => r.id === at.room_id);
        if (!room || !seatsIn(room).some((s) => s.row === at.row && s.pos === at.pos)) throw new ApiError(404, "That seat is not in this plan.");
        const held = await one(q, "SELECT student_id FROM seating_seats WHERE plan_id=$1 AND room_id=$2 AND row_no=$3 AND pos=$4", [plan.id, at.room_id, at.row, at.pos]);
        return { ...at, student: held?.student_id ?? null };
      };
      const from = await seat(req.body.from, "Seat");
      const to = await seat(req.body.to, "New seat");
      if (!from.student) throw bad("Nobody is sitting there.");
      await q("DELETE FROM seating_seats WHERE plan_id=$1 AND student_id = ANY($2::int[])", [plan.id, [from.student, to.student].filter(Boolean)]);
      for (const [at, student] of [[to, from.student], [from, to.student]]) {
        if (student) await q("INSERT INTO seating_seats (school_id, plan_id, room_id, row_no, pos, student_id) VALUES ($1,$2,$3,$4,$5,$6)", [req.user.school_id, plan.id, at.room_id, at.row, at.pos, student]);
      }
      await audit(q, req.user, "seating.plan_changed", "seating_plan", plan.id, { moved: to.student ? 2 : 1 });
    });
    res.json({ ok: true });
  });
  api.post("/seating/plans/:id/delete", can("academics"), async (req, res) => {
    const plan = await planOf(db.query, req);
    await db.query("DELETE FROM seating_plans WHERE id=$1", [plan.id]);
    await audit(db.query, req.user, "seating.plan_removed", "seating_plan", plan.id, { title: plan.title });
    res.json({ ok: true });
  });
}
