import { GatePassCron } from './gate-pass.cron';

it('marks ARRIVED when a pass with matching normalized plate is found', async () => {
  const active = [
    { id: 'gp1', plateNormalized: 'M000XX00', createdAt: new Date('2026-07-23T06:00:00Z') },
    { id: 'gp2', plateNormalized: 'A777AA77', createdAt: new Date('2026-07-23T06:00:00Z') },
  ];
  const prisma = {
    gatePass: { findMany: jest.fn().mockResolvedValue(active), update: jest.fn().mockResolvedValue({}) },
  };
  const smartgate = {
    enabled: true,
    findArrivals: jest.fn().mockResolvedValue([{ grz: 'М000ХХ00', timestamp: 1784818869 }]), // кириллица с ворот
  };
  await new GatePassCron(prisma as any, smartgate as any).sweep();
  expect(prisma.gatePass.update).toHaveBeenCalledTimes(1);
  expect(prisma.gatePass.update).toHaveBeenCalledWith(expect.objectContaining({
    where: { id: 'gp1' },
    data: expect.objectContaining({ status: 'ARRIVED', arrivedAt: new Date(1784818869 * 1000) }),
  }));
});
