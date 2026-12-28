/* The first screen: what do you want to do, and what is waiting. Written for someone who does not use computers much. */
import { useLoad, Loading, rs, classOf, byClass } from "./lib.jsx";
import { Ask, Today, Todo, marksText } from "./assistant.jsx";
import { Icon } from "./shell.jsx";

const Tile = ({ icon, title, text, onClick }) => (
  <button className="card action" onClick={onClick}><Icon name={icon} /><span><b>{title}</b><span className="mut">{text}</span></span></button>
);
/* The top of the home screen: the day, the school and a plain greeting. */
const Welcome = ({ me }) => (
  <section className="welcome">
    <div className="eyebrow">{new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" })} · {me.school.name}</div>
    <h1>{hello()}, {me.user.name.split(" ")[0]}</h1>
  </section>
);
/* One line of the daily routine. */
const Check = ({ ok, children }) => <li className={ok ? "ok" : ""}><Icon name={ok ? "check" : "ring"} />{children}</li>;
/* The work that comes round every day, counted from the real records: how much is done, and what is left. */
const Progress = ({ title, lines }) => {
  const done = lines.filter((l) => l[0]).length;
  return (
    <div className="card routine">
      <div className="row between"><h3>{title}</h3><span className="mut">{done} of {lines.length} done</span></div>
      <div className="bar" role="progressbar" aria-label={title} aria-valuemin="0" aria-valuemax={lines.length} aria-valuenow={done}><i style={{ width: `${lines.length ? (done / lines.length) * 100 : 100}%` }} /></div>
      <ul className="checklist">{lines.map(([ok, label]) => <Check key={label} ok={ok}>{label}</Check>)}</ul>
    </div>
  );
};
const hello = () => { const h = new Date().getHours(); return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening"; };
const students = (n) => `${n} student${n === 1 ? "" : "s"}`;

function TeacherHome({ me, go }) {
  const list = useLoad("/students");
  const marks = useLoad(`/attendance?view=full&date=${me.today}`);
  const exams = useLoad("/exams/pending");
  const talk = useLoad("/threads/waiting");
  if (!list.data || !marks.data) return <Loading error={list.error || marks.error} />;
  const done = new Set(marks.data.marks.map((m) => m.student_id));
  const classes = [...new Set(list.data.map(classOf))].sort(byClass).map((c) => {
    const group = list.data.filter((s) => classOf(s) === c);
    return { c, size: group.length, taken: group.every((s) => done.has(s.id)) };
  });
  const pending = exams.data?.filter((e) => e.missing) || [];
  const asked = talk.data?.count || 0;
  const waiting = classes.filter((x) => !x.taken).length + pending.length + (asked > 0);
  return (
    <>
      <Welcome me={me} />
      <div className="board">
      <div className="card"><h3>Needs your attention{waiting > 0 && <span className="count">{waiting}</span>}</h3>
        {classes.map((x) => x.taken
          ? <Todo key={x.c} icon="check" tone="ok" text={`Class ${x.c}: attendance is done.`}><span className="tag">Done</span></Todo>
          : <Todo key={x.c} icon="Attendance" tone="amb" text={`Class ${x.c}: attendance is not taken yet (${students(x.size)}).`}><button className="btn" onClick={() => go("Attendance")}>Take it now</button></Todo>)}
        {asked > 0 && <Todo icon="Parent messages" tone="amb" text={`${asked} parent${asked === 1 ? " is" : "s are"} waiting for a reply.`}><button className="btn" onClick={() => go("Parent messages")}>Open messages</button></Todo>}
        {pending.map((e) => <Todo key={e.id} icon="Exams" tone="amb" text={marksText(e)}><button className="btn" onClick={() => go("Exams", String(e.id))}>Enter marks</button></Todo>)}
        {!classes.length && <p>No class is given to you yet. Ask the school office to add your class.</p>}
      </div>
      <Progress title="Today's routine" lines={[...classes.map((x) => [x.taken, `Class ${x.c} attendance`]), [!pending.length, "Exam marks entered"]]} />
      </div>
      <h3>Quick actions</h3>
      <div className="grid tiles four">
        <Tile icon="Attendance" title="Take attendance" text="Tap who is absent, then save" onClick={() => go("Attendance")} />
        <Tile icon="Homework" title="Give homework" text="Parents see it at once" onClick={() => go("Homework")} />
        <Tile icon="Exams" title="Enter marks" text="Type the marks for your class" onClick={() => go("Exams")} />
        <Tile icon="My classes" title="See my students" text="Names and parents" onClick={() => go("My classes")} />
      </div>
    </>
  );
}

function OfficeHome({ me, go }) {
  const tile = (icon, title, text, ...to) => <Tile icon={icon} title={title} text={text} onClick={() => go(...to)} />;
  const list = useLoad("/today");
  const t = list.data;
  return (
    <>
      <Welcome me={me} />
      <Ask me={me} onDone={list.reload} />
      {t && <div className="card figures">
        {[["Students", t.students, "Students", ""], ["Present today", t.marked ? `${t.present} of ${t.marked}` : "Not marked yet", "Attendance", ""],
          ["Collected this month", rs(t.month), "Reports", ""], ["Fees overdue", rs(t.overdue.amount), "Pending fees", t.overdue.amount ? "red" : ""]].map(([label, value, page, tone]) => (
          <button className="figure" key={label} onClick={() => go(page)}><span className="mut">{label}</span><b className={`num ${tone}`}>{value}</b></button>))}
      </div>}
      <div className="board">
        <Today list={list} me={me} go={go} />
        {t && <Progress title="Today's routine" lines={[
          [t.classes > 0 && !t.unmarked.length, t.classes ? `Attendance: ${t.classes - t.unmarked.length} of ${t.classes} classes` : "Attendance"],
          [!t.absent.tell.length, "Absent children's parents told"],
          [!t.leave.length, "Leave requests answered"],
          [!t.overdue.remind.length, "Fee reminders sent"],
          [!t.calls.length, "Admission calls made"],
          [!t.exams.length, "Exam marks up to date"]]} />}
      </div>
      <h3>Quick actions</h3>
      <div className="grid tiles">
        {tile("money", "Collect a fee", "Find the student and take payment", "Collect fee")}
        {tile("Students", "Add a student", me.can.import ? "One student, or an Excel list" : "Write down the child's details", "Students", "add")}
        {tile("Pending fees", "Who has not paid?", "See the list of pending fees", "Pending fees")}
        {tile("Admissions", "New admission enquiry", "Note down a parent who asked", "Admissions")}
        {tile("Attendance", "Attendance", "See or correct today's marks", "Attendance")}
        {tile("Dashboard", "All numbers", "Fees, attendance and admissions", "Dashboard")}
      </div>
    </>
  );
}

export const Home = (props) => (props.me.user.role === "teacher" ? <TeacherHome {...props} /> : <OfficeHome {...props} />);
