/* The first screen: what do you want to do, and what is waiting. Written for someone who does not use computers much. */
import { useLoad, Loading, rs, classOf, byClass } from "./lib.jsx";
import { Ask, Today, Todo, marksText } from "./assistant.jsx";
import { Icon } from "./shell.jsx";
import { Ring, Streak, Check } from "./game.jsx";

const Tile = ({ icon, title, text, onClick }) => (
  <button className="card action" onClick={onClick}><Icon name={icon} /><span><b>{title}</b><span className="mut">{text}</span></span></button>
);
/* The top of the home screen: who, when, the streak, and whatever is passed in below (the Ask bar). */
const Welcome = ({ me, days, children }) => (
  <section className="welcome">
    <div className="row between">
      <div><div className="eyebrow">{new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" })} · {me.school.name}</div>
        <h1>{hello()}, {me.user.name.split(" ")[0]}</h1></div>
      {days !== undefined && <Streak days={days} />}
    </div>
    {children}
  </section>
);
const Progress = ({ title, lines }) => {
  const done = lines.filter((l) => l[0]).length;
  return (
    <div className="card progress"><Ring done={done} total={lines.length} />
      <div><h3>{title}</h3><p className="mut">{done === lines.length ? "Everything is done for today. Well done." : `${lines.length - done} left to finish today.`}</p>
        <ul className="checklist">{lines.map(([ok, label]) => <Check key={label} ok={ok}>{label}</Check>)}</ul></div></div>
  );
};
const hello = () => { const h = new Date().getHours(); return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening"; };
const students = (n) => `${n} student${n === 1 ? "" : "s"}`;

function TeacherHome({ me, go }) {
  const list = useLoad("/students");
  const marks = useLoad(`/attendance?view=full&date=${me.today}`);
  const exams = useLoad("/exams/pending");
  const run = useLoad("/streak");
  if (!list.data || !marks.data) return <Loading error={list.error || marks.error} />;
  const done = new Set(marks.data.marks.map((m) => m.student_id));
  const classes = [...new Set(list.data.map(classOf))].sort(byClass).map((c) => {
    const group = list.data.filter((s) => classOf(s) === c);
    return { c, size: group.length, taken: group.every((s) => done.has(s.id)) };
  });
  const pending = exams.data?.filter((e) => e.missing) || [];
  const waiting = classes.filter((x) => !x.taken).length + pending.length;
  return (
    <>
      <Welcome me={me} days={run.data?.days} />
      <Progress title="Today's checklist" lines={[...classes.map((x) => [x.taken, `Class ${x.c} attendance`]), [!pending.length, "Exam marks entered"]]} />
      <div className="card"><h3><Icon name="bolt" /> Ready for you{waiting > 0 && <span className="count">{waiting}</span>}</h3>
        {classes.map((x) => x.taken
          ? <Todo key={x.c} icon="check" tone="ok" text={`Class ${x.c}: attendance is done.`}><span className="tag">Done</span></Todo>
          : <Todo key={x.c} icon="Attendance" tone="amb" text={`Class ${x.c}: attendance is not taken yet (${students(x.size)}).`}><button className="btn" onClick={() => go("Attendance")}>Take it now</button></Todo>)}
        {pending.map((e) => <Todo key={e.id} icon="Exams" tone="amb" text={marksText(e)}><button className="btn" onClick={() => go("Exams", String(e.id))}>Enter marks</button></Todo>)}
        {!classes.length && <p>No class is given to you yet. Ask the school office to add your class.</p>}
      </div>
      <h3>Quick actions</h3>
      <div className="grid">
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
      <Welcome me={me} days={t?.streak}><Ask me={me} onDone={list.reload} /></Welcome>
      {t && <div className="board">
        <Progress title="Today's checklist" lines={[
          [t.classes > 0 && !t.unmarked.length, t.classes ? `Attendance: ${t.classes - t.unmarked.length} of ${t.classes} classes` : "Attendance"],
          [!t.absent.tell.length, "Absent children's parents told"],
          [!t.leave.length, "Leave requests answered"],
          [!t.overdue.remind.length, "Fee reminders sent"],
          [!t.calls.length, "Admission calls made"],
          [!t.exams.length, "Exam marks up to date"]]} />
        <div className="kpi-grid">
          {[["Students", t.students, "Students", "Students", ""], ["Present today", t.marked ? `${t.present} of ${t.marked}` : "Not marked", "Attendance", "Attendance", "ok"],
            ["Collected this month", rs(t.month), "Reports", "money", "ok"], ["Fees overdue", rs(t.overdue.amount), "Pending fees", "Pending fees", t.overdue.amount ? "red" : "ok"]].map(([label, value, page, icon, tone]) => (
            <button className="card kpi" key={label} onClick={() => go(page)}><span className={`chip ${tone}`}><Icon name={icon} /></span><span><span className="mut">{label}</span><b className="num">{value}</b></span></button>))}
        </div>
      </div>}
      <Today list={list} me={me} go={go} />
      <h3>Quick actions</h3>
      <div className="grid">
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
