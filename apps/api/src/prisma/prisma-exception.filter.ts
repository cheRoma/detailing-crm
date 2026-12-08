import { ArgumentsHost, Catch, ConflictException } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { Prisma } from '@prisma/client';

/** Maps known Prisma errors to proper HTTP responses instead of 500. */
@Catch(Prisma.PrismaClientKnownRequestError)
export class PrismaExceptionFilter extends BaseExceptionFilter {
  catch(exception: Prisma.PrismaClientKnownRequestError, host: ArgumentsHost) {
    if (exception.code === 'P2002') {
      const fields = (exception.meta?.target as string[] | undefined)?.join(', ') ?? 'unique field';
      return super.catch(new ConflictException(`Duplicate value for ${fields}`), host);
    }
    super.catch(exception, host);
  }
}
