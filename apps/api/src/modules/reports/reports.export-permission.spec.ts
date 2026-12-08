import { PERMISSIONS_KEY } from '../../common/decorators/require-permission.decorator';
import { ReportsController } from './reports.controller';

describe('report export authorization', () => {
  const permissionsOf = (handler: keyof ReportsController) =>
    Reflect.getMetadata(PERMISSIONS_KEY, ReportsController.prototype[handler]) as string[];

  it('requires report:export, on top of report:view, to download a report file', () => {
    expect(permissionsOf('enterpriseExport')).toEqual(['report:view', 'report:export']);
    expect(permissionsOf('poSummaryExport')).toEqual(['report:view', 'report:export']);
    expect(permissionsOf('salesSummaryExport')).toEqual(['report:view', 'report:export']);
  });

  it('keeps viewing a report on report:view alone', () => {
    expect(permissionsOf('enterpriseReport')).toEqual(['report:view']);
  });
});
