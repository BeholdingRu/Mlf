export const SABBATH_SCHOOL_LESSONS_URL = 'https://esd.adventist.org/library/periodicals/sabbath-school/adult-sabbath-school/'

export function SabbathSchoolLessons({ onClose, id }: { onClose: () => void; id?: string }) {
  return (
    <section id={id} className="sabbath-school-embedded-lessons" aria-label="Уроки Субботней школы">
      <div className="sabbath-school-embedded-lessons-heading">
        <strong>Уроки Субботней школы</strong>
        <button type="button" className="sabbath-school-link-cancel" onClick={onClose}>Закрыть</button>
      </div>
      <iframe title="Уроки Субботней школы" src={SABBATH_SCHOOL_LESSONS_URL} loading="lazy" />
    </section>
  )
}
