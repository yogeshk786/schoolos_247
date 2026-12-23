/* The first screen: what do you want to do, and what is waiting. Written for someone who does not use computers much. */
import { useLoad, Loading, rs, classOf, byClass } from "./lib.jsx";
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
  const { data: d, error } = useLoad("/dashboard");
  if (!d) return <Loading error={error} />;
  const today = d.todayByMode.reduce((t, x) => t + x.total, 0);
  const marked = Object.values(d.attendance).reduce((t, n) => t + n, 0);
  return (
    <>
      <h2>{hello()}, {me.user.name}</h2>
      <h3>What do you want to do?</h3>
      <div className="grid">
        <Tile icon="money" title="Collect a fee" text="Find the student and take payment" onClick={() => go("Collect fee")} />
        <Tile icon="Students" title="Add a student" text={me.can.import ? "One student, or an Excel list" : "Write down the child's details"} onClick={() => go("Students", "add")} />
        <Tile icon="Pending fees" title="Who has not paid?" text="See the list of pending fees" onClick={() => go("Pending fees")} />
        <Tile icon="Admissions" title="New admission enquiry" text="Note down a parent who asked" onClick={() => go("Admissions")} />
        <Tile icon="Attendance" title="Attendance" text="See or correct today's marks" onClick={() => go("Attendance")} />
        {me.can.message && <Tile icon="Notices" title="Send a notice" text="Holiday, meeting or event" onClick={() => go("Notices")} />}
      </div>
      <div className="two">
        <div className="card alerts"><h3>Waiting for you</h3>
          {d.students === 0 && <Todo text="There are no students yet." button="Add students" onClick={() => go("Students")} />}
          {d.pendingLeave > 0 && <Todo text={`${d.pendingLeave} leave request(s) need an answer.`} button="Answer" onClick={() => go("Leave")} />}
          {d.followUps > 0 && <Todo text={`${d.followUps} admission parent(s) to call today.`} button="See them" onClick={() => go("Admissions")} />}
          {d.overdue > 0 && <Todo text={`${rs(d.overdue)} of fees is late.`} button="See who" onClick={() => go("Pending fees")} />}
          {!d.students || d.pendingLeave || d.followUps || d.overdue ? null : <p>Nothing is waiting. All done.</p>}
        </div>
        <div className="card"><h3>Today so far</h3>
          <p>Money received: <b>{rs(today)}</b></p>
          <p>{marked ? <>Present: <b>{(d.attendance.present || 0) + (d.attendance.late || 0)}</b> · Absent: <b>{d.attendance.absent || 0}</b></> : "Attendance has not been taken yet."}</p>
          <button className="btn alt" onClick={() => go("Dashboard")}>See all numbers</button>
        </div>
      </div>
    </>
  );
}

export const Home = (props) => (props.me.user.role === "teacher" ? <TeacherHome {...props} /> : <OfficeHome {...props} />);
