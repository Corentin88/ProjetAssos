import { BadRequestException, ConflictException } from '@nestjs/common';

// Seuls les messages métier construits par le code sont transmis au client.
export class ContentInputError extends BadRequestException {}
export class MediaInUseError extends ConflictException {}
