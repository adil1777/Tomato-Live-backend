
import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';

import { EvaluationController } from './evaluation.controller.js';
import { EvaluationService } from './evaluation.service.js';

@Module({
  imports: [
    JwtModule.register({}),
  ],

  controllers: [
    EvaluationController,
  ],

  providers: [
    EvaluationService,
  ],
})
export class EvaluationModule {}
