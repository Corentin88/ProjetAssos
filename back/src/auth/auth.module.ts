import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { RuntimeConfig } from '../config/runtime.module.js';
import { MailModule } from '../mail/mail.service.js';
import { NewsletterCoreModule } from '../newsletter/newsletter-subscriptions.service.js';
import { AccountsService } from '../users/accounts.service.js';
import {
  AccessGuard,
  AuthRateGuard,
  BrowserOriginGuard,
  RegistrationRateGuard,
  RoleGuard,
} from './access.guard.js';
import { AccountLinksService } from './account-links.service.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { GoogleService } from './google.service.js';
import { SessionService } from './session.service.js';

@Module({
  imports: [
    MailModule,
    NewsletterCoreModule,
    JwtModule.registerAsync({
      inject: [RuntimeConfig],
      useFactory: (config: RuntimeConfig) => ({
        secret: config.jwtSecret,
        signOptions: { algorithm: 'HS256', issuer: 'projetassos' },
        verifyOptions: { issuer: 'projetassos' },
      }),
    }),
  ],
  controllers: [AuthController],
  providers: [
    AuthService,
    SessionService,
    GoogleService,
    AccountLinksService,
    AccountsService,
    AccessGuard,
    RoleGuard,
    BrowserOriginGuard,
    AuthRateGuard,
    RegistrationRateGuard,
  ],
  exports: [
    MailModule,
    AccountLinksService,
    AccountsService,
    SessionService,
    AccessGuard,
    RoleGuard,
    BrowserOriginGuard,
    AuthRateGuard,
  ],
})
export class AuthModule {}
