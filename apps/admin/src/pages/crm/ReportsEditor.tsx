import { REPORTS } from '@/lib/crm-setup-editing';
import { MoveButtons, Row, Rows, Switch, type EditorProps } from './parts';

/** Which reports staff may open, and which of the reports are boxes on the dashboard, in which order. */
export function ReportsEditor({ setup, change }: EditorProps) {
  const { staffReports, dashboardBoxes } = setup;
  const boxes = [...dashboardBoxes, ...REPORTS.map((one) => one.key).filter((key) => !dashboardBoxes.includes(key))];
  const name = (key: string) => REPORTS.find((one) => one.key === key)!.name;
  const move = (at: number, by: -1 | 1) => {
    const next = [...dashboardBoxes];
    [next[at], next[at + by]] = [next[at + by], next[at]];
    change('dashboardBoxes', next);
  };
  return (
    <>
      <h3 className="text-sm font-semibold text-slate-900">Which reports may managers and salespeople open?</h3>
      <Rows>
        {REPORTS.map(({ key, name }) => (
          <Row key={key} title={name}>
            <Switch on={staffReports.includes(key)} label={`Staff see ${name}`} onChange={(on) => change('staffReports', on ? [...staffReports, key] : staffReports.filter((one) => one !== key))} />
          </Row>
        ))}
      </Rows>
      <h3 className="mt-5 text-sm font-semibold text-slate-900">Which are boxes on the dashboard?</h3>
      <Rows>
        {boxes.map((key, i) => {
          const at = dashboardBoxes.indexOf(key);
          return (
            <Row key={key} title={name(key)}>
              {at >= 0 ? <MoveButtons name={name(key)} first={i === 0} last={at === dashboardBoxes.length - 1} onMove={(by) => move(at, by)} /> : null}
              <Switch on={at >= 0} label={`${name(key)} on the dashboard`} onChange={(on) => change('dashboardBoxes', on ? [...dashboardBoxes, key] : dashboardBoxes.filter((one) => one !== key))} />
            </Row>
          );
        })}
      </Rows>
    </>
  );
}
