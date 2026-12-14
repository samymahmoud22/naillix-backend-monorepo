import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { LoggerModule as PinoLoggerModule } from 'nestjs-pino';
import type { EnvConfig } from '../config/env.validation';

export const REQUEST_ID_HEADER = 'x-request-id';

export const REDACTED_LOG_PATHS: string[] = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-internal-api-key"]',
  'res.headers["set-cookie"]',
  '*.iban',
  '*.payoutBankIbanEnc',
  '*.BANK_ENCRYPTION_KEY',
  '*.password',
  '*.currentPassword',
  '*.newPassword',
  '*.confirmPassword',
  '*.passwordHash',
  '*.token',
  '*.accessToken',
  '*.refreshToken',
  '*.resetToken',
  '*.idToken',
  '*.nonce',
  '*.tokenHash',
  '*.codeHash',
  '*.paymobToken',
  '*.otp',
  '*.code',
  '*.cvv',
  '*.cardNumber',
  '*.allergies',
  '*.medicalConditions',
  '*.inheritedConditions',
  '*.currentMedications',
  '*.notesForDoctor',
  '*.notesForPatient',
  '*.impression',
  '*.LIVEKIT_API_SECRET',
  '*.reason',
  '*.reasonForVisit',
  '*.cancellationReason',
  '*.patientNote',
  '*.symptoms',
  '*.aiRawResponse',
];

@Module({
  imports: [
    PinoLoggerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<EnvConfig, true>) => {
        const nodeEnv = config.get('NODE_ENV', { infer: true });
        const isJest = Boolean(process.env.JEST_WORKER_ID);
        const isTest = nodeEnv === 'test' || isJest;
        const isDev = nodeEnv === 'development' && !isJest;
        let prettyTarget: string | undefined;
        if (isDev) {
          try {
            prettyTarget = require.resolve('pino-pretty');
          } catch {
            // The runtime image ships the JSON logger and omits development dependencies.
          }
        }

        return {
          forRoutes: ['{*path}'],
          pinoHttp: {
            level: isTest ? 'silent' : isDev ? 'debug' : 'info',
            genReqId: (req: IncomingMessage, res: ServerResponse): string => {
              const incoming = req.headers[REQUEST_ID_HEADER];
              const reqId =
                typeof incoming === 'string' && incoming.trim().length > 0
                  ? incoming.trim()
                  : randomUUID();
              res.setHeader('X-Request-Id', reqId);
              return reqId;
            },
            serializers: {
              req: (req: { id?: string; method?: string; url?: string }) => {
                const medicalRoute = req.url?.match(
                  /^\/api\/v1\/(scans|consultations|video|conversations|payments|billing|subscriptions|doctors\/me\/(?:bank|earnings|payments|settlements)|admin\/settlements|admin\/plans|admin\/payments)(?:[/?]|$)/,
                );
                if (medicalRoute)
                  return { id: req.id, method: req.method, url: '/api/v1/' + medicalRoute[1] };
                if (/^\/api\/v1\/doctors\/[^/]+\/slots(?:[?]|$)/.test(req.url ?? ''))
                  return { id: req.id, method: req.method, url: '/api/v1/doctors/:id/slots' };
                return req;
              },
            },
            redact: {
              paths: REDACTED_LOG_PATHS,
              censor: '[REDACTED]',
            },
            transport: prettyTarget
              ? {
                  target: prettyTarget,
                  options: {
                    singleLine: true,
                    colorize: true,
                    translateTime: 'SYS:standard',
                  },
                }
              : undefined,
          },
        };
      },
    }),
  ],
})
export class AppLoggerModule {}
