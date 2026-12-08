import 'reflect-metadata';
import { ClassConstructor, plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateServiceDto, UpdateServiceDto } from './dto/service.dto';

// The studio cut fields must survive the DTO — a field the whitelist has never heard of is stripped
// silently, so they have to be declared and validated here or they never reach the service.
async function errorsFor<T extends object>(cls: ClassConstructor<T>, obj: Record<string, unknown>) {
  const dto = plainToInstance(cls, obj);
  return validate(dto);
}

describe('CreateServiceDto — studio cut', () => {
  const base = { name: 'Мойка', durationMin: 30 };

  it('rejects a payload missing masterStudioCutKind/Value (required)', async () => {
    const errors = await errorsFor(CreateServiceDto, { ...base });
    const props = errors.map((e) => e.property);
    expect(props).toContain('masterStudioCutKind');
    expect(props).toContain('masterStudioCutValue');
  });

  it('rejects an unknown kind', async () => {
    const errors = await errorsFor(CreateServiceDto, {
      ...base,
      masterStudioCutKind: 'BOGUS',
      masterStudioCutValue: 10,
    });
    expect(errors.map((e) => e.property)).toContain('masterStudioCutKind');
  });

  it('rejects a negative value (Min 0)', async () => {
    const errors = await errorsFor(CreateServiceDto, {
      ...base,
      masterStudioCutKind: 'PCT',
      masterStudioCutValue: -5,
    });
    expect(errors.map((e) => e.property)).toContain('masterStudioCutValue');
  });

  it('accepts a valid PCT payload', async () => {
    const errors = await errorsFor(CreateServiceDto, {
      ...base,
      masterStudioCutKind: 'PCT',
      masterStudioCutValue: 50,
    });
    expect(errors).toHaveLength(0);
  });
});

describe('UpdateServiceDto — studio cut', () => {
  it('accepts a payload with the studio cut fields omitted (optional on update)', async () => {
    const errors = await errorsFor(UpdateServiceDto, { name: 'Мойка' });
    expect(errors).toHaveLength(0);
  });
});
