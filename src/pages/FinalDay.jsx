import { finalDayText } from '../i18n/finalDay';

/** The program of the final day and its rules; only the schedule is open at first. */
export default function FinalDay({ language }) {
  const dt = finalDayText[language] || finalDayText.ru;
  return (
    <section className="qt-final-day" aria-labelledby="final-day-title">
      <h3 className="qt-final-todo" id="final-day-title">{dt.title}</h3>
      <p>{dt.intro}</p>
      <p className="qt-final-freeze"><strong>{dt.freezeTitle}</strong> {dt.freezeText}</p>
      <details open>
        <summary>{dt.schedule}</summary>
        <table>
          <thead className="qt-visually-hidden">
            <tr><th scope="col">{dt.time}</th><th scope="col">{dt.event}</th></tr>
          </thead>
          <tbody>
            {dt.rows.map(([time, event]) => (
              <tr key={time}><th scope="row">{time}</th><td>{event}</td></tr>
            ))}
          </tbody>
        </table>
      </details>
      {dt.sections.map((section) => (
        <details key={section.title}>
          <summary>{section.title}</summary>
          <ul>{section.items.map((item) => <li key={item}>{item}</li>)}</ul>
        </details>
      ))}
    </section>
  );
}
