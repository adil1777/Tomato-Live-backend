
import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
} from '@nestjs/common';

import {
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';

import { EvaluationService } from './evaluation.service.js';
import { CreateActorsDto } from './dto/create-actors.dto.js';

@ApiTags('Evaluation')
@Controller('eval')
export class EvaluationController {
  constructor(
    private readonly evaluationService: EvaluationService,
  ) {}

  @Post('actors')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Create evaluation actors',
    description:
      'Creates test riders, restaurants and customers when evaluation mode is enabled.',
  })
  createActors(@Body() dto: CreateActorsDto) {
    return this.evaluationService.createActors(dto);
  }
}
