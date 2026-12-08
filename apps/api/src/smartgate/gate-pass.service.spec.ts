import { BadRequestException, ConflictException } from '@nestjs/common';
import { GatePassService } from './gate-pass.service';

const smartgate = { enabled: true, issueVehicle: jest.fn(), revokeVehicle: jest.fn() };
const audit = { record: jest.fn() };

function make(prisma: any) {
  return new GatePassService(prisma as any, smartgate as any, audit as any);
}
const booking = {
  id: 'b1', orgId: 'o1', vehicleId: 'v1', startsAt: new Date('2026-07-23T10:00:00Z'),
  vehicle: { plate: 'М000ХХ00' }, client: { name: 'Иван', phone: '+79990000000' },
};

beforeEach(() => jest.clearAllMocks());

it('preserves an active pass when the integration is disconnected', async () => {
  const gatePass = { findFirst: jest.fn().mockResolvedValue({ id: 'existing' }), update: jest.fn() };
  const service = new GatePassService({ gatePass } as never, { ...smartgate, enabled: false } as never, audit as never);
  await expect(service.revoke('o1', 'b1', { userId: 'u1' })).rejects.toThrow('SmartGate');
  expect(gatePass.update).not.toHaveBeenCalled();
  expect(audit.record).not.toHaveBeenCalled();
});

it('issues: calls smartgate and stores a GatePass', async () => {
  smartgate.issueVehicle.mockResolvedValue('veh-9');
  const prisma = {
    booking: { findFirst: jest.fn().mockResolvedValue(booking) },
    gatePass: { findFirst: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue({ id: 'gp1' }) },
  };
  const res = await make(prisma).issue('o1', 'b1', { userId: 'u1' });
  expect(smartgate.issueVehicle).toHaveBeenCalledWith(expect.objectContaining({ plate: 'М000ХХ00' }));
  expect(prisma.gatePass.create).toHaveBeenCalledWith(expect.objectContaining({
    data: expect.objectContaining({ smartgateVehicleId: 'veh-9', plateNormalized: 'M000XX00', status: 'ISSUED' }),
  }));
  expect(res.id).toBe('gp1');
});

it('rejects a booking without a plate', async () => {
  const prisma = { booking: { findFirst: jest.fn().mockResolvedValue({ ...booking, vehicle: { plate: null } }) }, gatePass: { findFirst: jest.fn() } };
  await expect(make(prisma).issue('o1', 'b1', { userId: 'u1' })).rejects.toBeInstanceOf(BadRequestException);
  expect(smartgate.issueVehicle).not.toHaveBeenCalled();
});

it('409 when an active pass already exists', async () => {
  const prisma = { booking: { findFirst: jest.fn().mockResolvedValue(booking) }, gatePass: { findFirst: jest.fn().mockResolvedValue({ id: 'gp0' }) } };
  await expect(make(prisma).issue('o1', 'b1', { userId: 'u1' })).rejects.toBeInstanceOf(ConflictException);
});
