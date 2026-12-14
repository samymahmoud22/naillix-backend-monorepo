import { BadRequestException } from '@nestjs/common';
import { LocaleCode, NotificationCategory } from '@prisma/client';
import { NotificationTemplateService } from './notification-template.service';

describe('NotificationTemplateService (unit)', () => {
  const service = new NotificationTemplateService();

  it('renders English and Arabic localized templates and falls back to English for unsupported locales', () => {
    const en = service.render(
      'scan.completed',
      LocaleCode.en,
      {},
      '11111111-1111-4111-8111-111111111111',
    );
    expect(en.locale).toBe(LocaleCode.en);
    expect(en.category).toBe(NotificationCategory.ai_scan);
    expect(en.title).toBe('Your AI scan update is ready');
    expect(en.body).toContain('not a medical diagnosis');
    expect(en.deepLink).toBe('naillix://scans/11111111-1111-4111-8111-111111111111');

    const ar = service.render(
      'scan.completed',
      LocaleCode.ar,
      {},
      '11111111-1111-4111-8111-111111111111',
    );
    expect(ar.locale).toBe(LocaleCode.ar);
    expect(ar.title).toContain('تحديث فحص الأظافر');
    expect(ar.body).toContain('لا يُعد تشخيصًا طبيًا');

    const fallback = service.render(
      'payment.confirmed',
      LocaleCode.fr,
      {},
      '22222222-2222-4222-8222-222222222222',
    );
    expect(fallback.locale).toBe(LocaleCode.en);
    expect(fallback.deepLink).toBe('naillix://payments/22222222-2222-4222-8222-222222222222');
  });

  it('rejects disallowed medical, financial, credential, or external URL parameters', () => {
    expect(() =>
      service.render('scan.completed', LocaleCode.en, { diagnosis: 'onychomycosis' }),
    ).toThrow(BadRequestException);

    expect(() =>
      service.render('chat.message_received', LocaleCode.en, { messageBody: 'Secret text' }),
    ).toThrow(BadRequestException);

    expect(() =>
      service.render('settlement.bank_changed', LocaleCode.en, { iban: 'EG1234567890' }),
    ).toThrow(BadRequestException);

    expect(() =>
      service.render('payment.confirmed', LocaleCode.en, { link: 'https://evil.example.com/pay' }),
    ).toThrow(BadRequestException);
  });

  it('keeps privacy-sensitive templates free of diagnostic claims and private chat content', () => {
    const chatEn = service.render(
      'chat.message_received',
      LocaleCode.en,
      {},
      '33333333-3333-4333-8333-333333333333',
    );
    expect(chatEn.body).toBe('You have a new message in Naillix. Open the app to read it.');
    expect(chatEn.deepLink).toBe('naillix://conversations/33333333-3333-4333-8333-333333333333');
  });
});
