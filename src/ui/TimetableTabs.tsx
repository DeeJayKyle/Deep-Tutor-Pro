import { navigate } from '../state/router';
import { Tabs } from './kit';

/** The week, the exams and the hours taught belong together. */
export const TimetableTabs = ({ value }: { value: 'week' | 'exams' | 'hours' }) => (
  <Tabs
    value={value}
    onChange={(t) => navigate(t === 'week' ? '/timetable' : `/timetable/${t}`)}
    tabs={[
      { id: 'week', label: 'Lessons' },
      { id: 'exams', label: 'Exams' },
      { id: 'hours', label: 'Teaching hours' },
    ]}
  />
);
