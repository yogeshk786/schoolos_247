/* The first screen: what do you want to do, and what is waiting. Written for someone who does not use computers much. */
import { useLoad, Loading, classOf, byClass } from "./lib.jsx";
import { Ask, Today, marksText } from "./assistant.jsx";
import { Icon } from "./shell.jsx";

const Tile = ({ icon, title, text, onClick }) => (
  <button className="card action" onClick={onClick}><Icon name={icon} /><span><b>{title}</b><span className="mut">{text}</span></span></button>
);
const Todo = ({ text, button, onClick }) => <div className="row"><span>{text}</span><button className="btn" onClick={onClick}>{button}</button></div>;
const hello = () => { const h = new Date().getHours(); return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening"; };
const students = (n) => `${n} student${n === 1 ? "" : "s"}`;

function TeacherHome({ me, go }) {
  const list = useLoad("/students");
  const marks = useLoad(`/attendance?view=full&date=${me.today}`);
  const exams = useLoad("/exams/pending");
  if (!list.data || !marks.data) return <Loading error={list.error || marks.error} />;
  const done = new Set(marks.data.marks.map((m) => m.student_id));
  const classes = [...new Set(list.data.map(classOf))].sort(byClass).map((c) => {
    const group = list.data.filter((s) => classOf(s) === c);
    return { c, size: group.length, taken: group.every((s) => done.has(s.id)) };
  });
  return (
    <>
      <h2>{hello()}, {me.user.name}</h2>
      <div className="card alerts"><h3>Today</h3>
        {classes.map((x) => x.taken
          ? <div className="row" key={x.c}><span>Class {x.c}: attendance is done.</span><span className="tag">Done</span></div>
          : <Todo key={x.c} text={`Class ${x.c}: attendance is not taken yet (${students(x.size)}).`} button="Take it now" onClick={() => go("Attendance")} />)}
        {exams.data?.filter((e) => e.missing).map((e) => <Todo key={e.id} text={marksText(e)} button="Enter marks" onClick={() => go("Exams", String(e.id))} />)}
        {!classes.length && <p>No class is given to you yet. Ask the school office to add your class.</p>}
      </div>
      <h3>What do you want to do?</h3>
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
  return (
    <>
      <h2>{hello()}, {me.user.name}</h2>
      <Ask me={me} onDone={list.reload} />
      <Today list={list} me={me} go={go} />
      <h3>Or do it yourself</h3>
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
