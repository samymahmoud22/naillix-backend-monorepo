import { BadRequestException, Injectable } from '@nestjs/common';
import { LocaleCode, NotificationCategory } from '@prisma/client';

export type NotificationTemplateKey =
  | 'security.password_changed'
  | 'security.password_reset_completed'
  | 'security.refresh_token_reuse'
  | 'security.logout_all'
  | 'verification.submitted'
  | 'verification.resubmitted'
  | 'verification.approved'
  | 'verification.changes_requested'
  | 'verification.rejected'
  | 'scan.submitted'
  | 'scan.completed'
  | 'scan.failed'
  | 'scan.reviewed'
  | 'scan.retake_requested'
  | 'appointment.created'
  | 'appointment.confirmed'
  | 'appointment.rescheduled'
  | 'appointment.cancelled'
  | 'appointment.reminder'
  | 'consultation.accepted'
  | 'consultation.declined'
  | 'consultation.ready'
  | 'consultation.started'
  | 'consultation.completed'
  | 'consultation.notes_available'
  | 'consultation.rating_requested'
  | 'chat.message_received'
  | 'payment.confirmed'
  | 'payment.failed'
  | 'payment.reconciliation_required'
  | 'payment.refund_requested'
  | 'payment.refund_completed'
  | 'payment.receipt_available'
  | 'subscription.activated'
  | 'subscription.renewed'
  | 'subscription.canceled'
  | 'subscription.expired'
  | 'subscription.expiring'
  | 'subscription.renewal_failed'
  | 'settlement.earning_recorded'
  | 'settlement.prepared'
  | 'settlement.approved'
  | 'settlement.paid'
  | 'settlement.failed'
  | 'settlement.review_required'
  | 'settlement.bank_changed'
  | 'admin.new_doctor_application'
  | 'admin.payment_reconciliation_required'
  | 'admin.settlement_review_required'
  | 'admin.refund_requested';

export type SafeTemplateParams = Record<string, string | number | undefined>;

export interface RenderedNotificationContent {
  locale: LocaleCode;
  templateKey: NotificationTemplateKey;
  category: NotificationCategory;
  title: string;
  body: string;
  emailSubject?: string;
  emailBody?: string;
  deepLink: string | null;
}

interface TemplateEntry {
  category: NotificationCategory;
  en: { title: string; body: string; emailSubject?: string; emailBody?: string };
  ar: { title: string; body: string; emailSubject?: string; emailBody?: string };
  buildDeepLink: (resourceId?: string | null) => string | null;
}

const DISALLOWED_PARAM_KEYS = new Set([
  'diagnosis',
  'prediction',
  'confidence',
  'aiStatus',
  'messageBody',
  'clinicalNotes',
  'nationalId',
  'iban',
  'bankAccount',
  'token',
  'otp',
  'password',
  'presignedUrl',
  'videoToken',
]);

const TEMPLATES: Readonly<Record<NotificationTemplateKey, TemplateEntry>> = {
  'security.password_changed': {
    category: NotificationCategory.security,
    en: {
      title: 'Password updated',
      body: 'Your Naillix account password was changed. If this was not you, reset your password immediately.',
      emailSubject: 'Naillix Security Alert — Password changed',
    },
    ar: {
      title: 'تم تحديث كلمة المرور',
      body: 'تم تغيير كلمة مرور حسابك في Naillix. إذا لم تقم بذلك، يرجى إعادة تعيين كلمة المرور فورًا.',
      emailSubject: 'تنبيه أمني من Naillix — تم تغيير كلمة المرور',
    },
    buildDeepLink: () => 'naillix://security',
  },
  'security.password_reset_completed': {
    category: NotificationCategory.security,
    en: {
      title: 'Password reset completed',
      body: 'Your account password was reset and active sessions were signed out for your protection.',
      emailSubject: 'Naillix Security Alert — Password reset completed',
    },
    ar: {
      title: 'اكتمل إعادة تعيين كلمة المرور',
      body: 'تمت إعادة تعيين كلمة المرور وتسجيل الخروج من الجلسات النشطة لحماية حسابك.',
      emailSubject: 'تنبيه أمني من Naillix — اكتمل إعادة تعيين كلمة المرور',
    },
    buildDeepLink: () => 'naillix://security',
  },
  'security.refresh_token_reuse': {
    category: NotificationCategory.security,
    en: {
      title: 'Unusual session activity detected',
      body: 'A revoked session token was reused. Affected sessions were signed out automatically.',
      emailSubject: 'Naillix Security Alert — Unusual session activity',
    },
    ar: {
      title: 'تم رصد نشاط غير معتاد على الجلسة',
      body: 'تمت محاولة استخدام رمز جلسة ملغى، وتم إنهاء الجلسات المتأثرة تلقائيًا لحماية حسابك.',
      emailSubject: 'تنبيه أمني من Naillix — نشاط غير معتاد على الجلسة',
    },
    buildDeepLink: () => 'naillix://security',
  },
  'security.logout_all': {
    category: NotificationCategory.security,
    en: {
      title: 'Signed out from all devices',
      body: 'All active sessions on your Naillix account were signed out.',
    },
    ar: {
      title: 'تم تسجيل الخروج من جميع الأجهزة',
      body: 'تم إنهاء جميع الجلسات النشطة على حسابك في Naillix.',
    },
    buildDeepLink: () => 'naillix://security',
  },
  'verification.submitted': {
    category: NotificationCategory.verification,
    en: {
      title: 'Verification application received',
      body: 'We have received your verification application and uploaded credentials for administrative review.',
      emailSubject: 'Naillix — Verification application submitted',
    },
    ar: {
      title: 'تم استلام طلب التوثيق',
      body: 'تم استلام طلب التوثيق والمستندات المرفوعة وجارٍ مراجعتها من قبل الإدارة.',
      emailSubject: 'Naillix — تم استلام طلب التوثيق',
    },
    buildDeepLink: () => 'naillix://verification',
  },
  'verification.resubmitted': {
    category: NotificationCategory.verification,
    en: {
      title: 'Updated verification application received',
      body: 'Your updated verification documents have been submitted for review.',
      emailSubject: 'Naillix — Verification application submitted',
    },
    ar: {
      title: 'تم استلام طلب التوثيق المحدّث',
      body: 'تم إرسال مستندات التوثيق المحدّثة للمراجعة الإدارية.',
      emailSubject: 'Naillix — تم إعادة تقديم طلب التوثيق',
    },
    buildDeepLink: () => 'naillix://verification',
  },
  'verification.approved': {
    category: NotificationCategory.verification,
    en: {
      title: 'Doctor verification approved',
      body: 'Your medical license and credentials have been verified and approved.',
      emailSubject: 'Naillix — Your doctor verification is approved',
    },
    ar: {
      title: 'تم اعتماد توثيق الحساب الطبي',
      body: 'تم التحقق من ترخيصك الطبي ومؤهلاتك واعتماد حسابك بنجاح.',
      emailSubject: 'Naillix — تمت الموافقة على توثيق حسابك الطبي',
    },
    buildDeepLink: () => 'naillix://verification',
  },
  'verification.changes_requested': {
    category: NotificationCategory.verification,
    en: {
      title: 'Updates required for verification',
      body: 'Additional updates are required before your verification can be approved. Open the app to review details.',
      emailSubject: 'Naillix — Action required for your doctor verification',
    },
    ar: {
      title: 'مطلوب تعديلات لإكمال التوثيق',
      body: 'يلزم تحديث بعض المستندات قبل اعتماد التوثيق. افتح التطبيق لمراجعة الملاحظات.',
      emailSubject: 'Naillix — مطلوب إجراء لتوثيق حسابك الطبي',
    },
    buildDeepLink: () => 'naillix://verification',
  },
  'verification.rejected': {
    category: NotificationCategory.verification,
    en: {
      title: 'Update on your verification application',
      body: 'Your doctor verification application was not approved. Open the app to view guidance and resubmit.',
      emailSubject: 'Naillix — Update on your doctor verification application',
    },
    ar: {
      title: 'تحديث بشأن طلب التوثيق',
      body: 'لم تتم الموافقة على طلب التوثيق حاليًا. افتح التطبيق لمراجعة السبب وإعادة التقديم.',
      emailSubject: 'Naillix — تحديث بشأن طلب توثيق الحساب الطبي',
    },
    buildDeepLink: () => 'naillix://verification',
  },
  'scan.submitted': {
    category: NotificationCategory.ai_scan,
    en: {
      title: 'Nail scan received',
      body: 'Your nail photos have been submitted for automated informational analysis.',
    },
    ar: {
      title: 'تم استلام فحص الأظافر',
      body: 'تم إرسال صور الأظافر للتحليل الإرشادي الآلي.',
    },
    buildDeepLink: (id) => (id ? `naillix://scans/${id}` : 'naillix://scans'),
  },
  'scan.completed': {
    category: NotificationCategory.ai_scan,
    en: {
      title: 'Your AI scan update is ready',
      body: 'Automated informational guidance for your nail scan is ready to view in Naillix. This is not a medical diagnosis.',
    },
    ar: {
      title: 'تحديث فحص الأظافر جاهز',
      body: 'أصبح التقرير الإرشادي الآلي لفحص الأظافر جاهزًا داخل تطبيق Naillix. هذا التقرير لا يُعد تشخيصًا طبيًا.',
    },
    buildDeepLink: (id) => (id ? `naillix://scans/${id}` : 'naillix://scans'),
  },
  'scan.failed': {
    category: NotificationCategory.ai_scan,
    en: {
      title: 'Could not complete nail scan',
      body: 'We could not finish analyzing your recent nail scan. Open the app to retry with clear photos.',
    },
    ar: {
      title: 'تعذر إكمال تحليل فحص الأظافر',
      body: 'لم نتمكن من إكمال تحليل الفحص الأخير. افتح التطبيق لإعادة المحاولة بصور واضحة.',
    },
    buildDeepLink: (id) => (id ? `naillix://scans/${id}` : 'naillix://scans'),
  },
  'scan.reviewed': {
    category: NotificationCategory.ai_scan,
    en: {
      title: 'Doctor review available for your nail scan',
      body: 'A verified doctor has added a professional review for your nail scan. Open Naillix to read it.',
    },
    ar: {
      title: 'مراجعة الطبيب جاهزة لفحص الأظافر',
      body: 'أضاف طبيب معتمد مراجعة مهنية لفحص الأظافر الخاص بك. افتح تطبيق Naillix لقراءتها.',
    },
    buildDeepLink: (id) => (id ? `naillix://scans/${id}` : 'naillix://scans'),
  },
  'scan.retake_requested': {
    category: NotificationCategory.ai_scan,
    en: {
      title: 'New nail photo requested by your doctor',
      body: 'Your doctor requested clearer photos for your recent nail scan. Open Naillix to see the guidance.',
    },
    ar: {
      title: 'طلب الطبيب إعادة تصوير الأظافر',
      body: 'طلب طبيبك صورًا أوضح لفحص الأظافر الأخير. افتح تطبيق Naillix لعرض الإرشادات.',
    },
    buildDeepLink: (id) => (id ? `naillix://scans/${id}` : 'naillix://scans'),
  },
  'appointment.created': {
    category: NotificationCategory.appointment,
    en: {
      title: 'Appointment request created',
      body: 'Your appointment request has been created. Open Naillix to view booking details.',
      emailSubject: 'Naillix — Appointment request created',
    },
    ar: {
      title: 'تم إنشاء طلب موعد',
      body: 'تم إنشاء طلب الموعد الخاص بك. افتح تطبيق Naillix لعرض التفاصيل.',
      emailSubject: 'Naillix — تم إنشاء طلب موعد',
    },
    buildDeepLink: (id) => (id ? `naillix://appointments/${id}` : 'naillix://appointments'),
  },
  'appointment.confirmed': {
    category: NotificationCategory.appointment,
    en: {
      title: 'Appointment confirmed',
      body: 'Your appointment booking is confirmed. Open Naillix for schedule details.',
      emailSubject: 'Naillix — Appointment confirmed',
    },
    ar: {
      title: 'تم تأكيد الموعد',
      body: 'تم تأكيد حجز موعدك. افتح تطبيق Naillix لمراجعة تفاصيل الجدول.',
      emailSubject: 'Naillix — تم تأكيد الموعد',
    },
    buildDeepLink: (id) => (id ? `naillix://appointments/${id}` : 'naillix://appointments'),
  },
  'appointment.rescheduled': {
    category: NotificationCategory.appointment,
    en: {
      title: 'Appointment rescheduled',
      body: 'Your appointment schedule has been updated. Open Naillix to review the new time.',
      emailSubject: 'Naillix — Appointment rescheduled',
    },
    ar: {
      title: 'تمت إعادة جدولة الموعد',
      body: 'تم تحديث موعدك. افتح تطبيق Naillix لمراجعة الوقت الجديد.',
      emailSubject: 'Naillix — تمت إعادة جدولة الموعد',
    },
    buildDeepLink: (id) => (id ? `naillix://appointments/${id}` : 'naillix://appointments'),
  },
  'appointment.cancelled': {
    category: NotificationCategory.appointment,
    en: {
      title: 'Appointment cancelled',
      body: 'An appointment on your schedule was cancelled. Open Naillix for status details.',
      emailSubject: 'Naillix — Appointment cancelled',
    },
    ar: {
      title: 'تم إلغاء الموعد',
      body: 'تم إلغاء أحد المواعيد في جدولك. افتح تطبيق Naillix لمراجعة التفاصيل.',
      emailSubject: 'Naillix — تم إلغاء الموعد',
    },
    buildDeepLink: (id) => (id ? `naillix://appointments/${id}` : 'naillix://appointments'),
  },
  'appointment.reminder': {
    category: NotificationCategory.appointment,
    en: {
      title: 'Upcoming appointment reminder',
      body: 'You have an upcoming appointment scheduled soon. Open Naillix to prepare.',
      emailSubject: 'Naillix — Upcoming appointment reminder',
    },
    ar: {
      title: 'تذكير بموعد قادم',
      body: 'لديك موعد قادم قريبًا. افتح تطبيق Naillix للاستعداد.',
      emailSubject: 'Naillix — تذكير بموعد قادم',
    },
    buildDeepLink: (id) => (id ? `naillix://appointments/${id}` : 'naillix://appointments'),
  },
  'consultation.accepted': {
    category: NotificationCategory.consultation,
    en: {
      title: 'Consultation accepted',
      body: 'Your consultation request was accepted. Open Naillix for session details.',
    },
    ar: {
      title: 'تم قبول الاستشارة',
      body: 'تم قبول طلب الاستشارة الخاص بك. افتح تطبيق Naillix لعرض التفاصيل.',
    },
    buildDeepLink: (id) => (id ? `naillix://consultations/${id}` : 'naillix://consultations'),
  },
  'consultation.declined': {
    category: NotificationCategory.consultation,
    en: {
      title: 'Consultation declined',
      body: 'A consultation request was declined. Open Naillix to review next options.',
    },
    ar: {
      title: 'تم رفض طلب الاستشارة',
      body: 'تم رفض طلب الاستشارة. افتح تطبيق Naillix لمراجعة الخيارات المتاحة.',
    },
    buildDeepLink: (id) => (id ? `naillix://consultations/${id}` : 'naillix://consultations'),
  },
  'consultation.ready': {
    category: NotificationCategory.consultation,
    en: {
      title: 'Consultation room is ready',
      body: 'Your telehealth consultation session is ready to join inside Naillix.',
    },
    ar: {
      title: 'غرفة الاستشارة جاهزة',
      body: 'جلسة الاستشارة المرئية جاهزة للانضمام عبر تطبيق Naillix.',
    },
    buildDeepLink: (id) => (id ? `naillix://consultations/${id}` : 'naillix://consultations'),
  },
  'consultation.started': {
    category: NotificationCategory.consultation,
    en: {
      title: 'Consultation started',
      body: 'Your consultation session has started in Naillix.',
    },
    ar: {
      title: 'بدأت الاستشارة',
      body: 'بدأت جلسة الاستشارة الخاصة بك داخل تطبيق Naillix.',
    },
    buildDeepLink: (id) => (id ? `naillix://consultations/${id}` : 'naillix://consultations'),
  },
  'consultation.completed': {
    category: NotificationCategory.consultation,
    en: {
      title: 'Consultation completed',
      body: 'Your consultation has been marked completed. Open Naillix to review your summary.',
    },
    ar: {
      title: 'اكتملت الاستشارة',
      body: 'تم إتمام الاستشارة بنجاح. افتح تطبيق Naillix لمراجعة الملخص.',
    },
    buildDeepLink: (id) => (id ? `naillix://consultations/${id}` : 'naillix://consultations'),
  },
  'consultation.notes_available': {
    category: NotificationCategory.consultation,
    en: {
      title: 'Consultation summary available',
      body: 'Your doctor added post-consultation guidance. Sign in to Naillix to read it privately.',
    },
    ar: {
      title: 'ملخص الاستشارة متاح الآن',
      body: 'أضاف الطبيب إرشادات ما بعد الاستشارة. سجّل الدخول إلى Naillix لقراءتها بخصوصية.',
    },
    buildDeepLink: (id) => (id ? `naillix://consultations/${id}` : 'naillix://consultations'),
  },
  'consultation.rating_requested': {
    category: NotificationCategory.consultation,
    en: {
      title: 'Share feedback on your consultation',
      body: 'Your consultation is complete. Open Naillix if you would like to rate your experience.',
    },
    ar: {
      title: 'شاركنا تقييمك للاستشارة',
      body: 'اكتملت استشارتك. افتح تطبيق Naillix إذا كنت ترغب في تقييم تجربتك.',
    },
    buildDeepLink: (id) => (id ? `naillix://consultations/${id}` : 'naillix://consultations'),
  },
  'chat.message_received': {
    category: NotificationCategory.chat,
    en: {
      title: 'New private message',
      body: 'You have a new message in Naillix. Open the app to read it.',
    },
    ar: {
      title: 'رسالة خاصة جديدة',
      body: 'لديك رسالة جديدة في Naillix. افتح التطبيق لقراءتها.',
    },
    buildDeepLink: (id) => (id ? `naillix://conversations/${id}` : 'naillix://conversations'),
  },
  'payment.confirmed': {
    category: NotificationCategory.payment,
    en: {
      title: 'Payment confirmed',
      body: 'Your payment has been verified and confirmed. Open Naillix to view your receipt.',
      emailSubject: 'Naillix — Payment confirmed',
    },
    ar: {
      title: 'تم تأكيد الدفع',
      body: 'تم التحقق من عملية الدفع وتأكيدها. افتح تطبيق Naillix لعرض الإيصال.',
      emailSubject: 'Naillix — تم تأكيد الدفع',
    },
    buildDeepLink: (id) => (id ? `naillix://payments/${id}` : 'naillix://payments'),
  },
  'payment.failed': {
    category: NotificationCategory.payment,
    en: {
      title: 'Payment was not completed',
      body: 'Your recent payment attempt did not succeed. Open Naillix to check details or retry.',
      emailSubject: 'Naillix — Payment failed',
    },
    ar: {
      title: 'لم تكتمل عملية الدفع',
      body: 'لم تنجح محاولة الدفع الأخيرة. افتح تطبيق Naillix لمراجعة التفاصيل أو إعادة المحاولة.',
      emailSubject: 'Naillix — فشل عملية الدفع',
    },
    buildDeepLink: (id) => (id ? `naillix://payments/${id}` : 'naillix://payments'),
  },
  'payment.reconciliation_required': {
    category: NotificationCategory.payment,
    en: {
      title: 'Payment under verification',
      body: 'A payment transaction requires verification review. Open Naillix for current status.',
      emailSubject: 'Naillix — Payment verification update',
    },
    ar: {
      title: 'عملية الدفع قيد المراجعة',
      body: 'تتطلب عملية الدفع مراجعة للتحقق من حالتها. افتح تطبيق Naillix لمتابعة التحديثات.',
      emailSubject: 'Naillix — مراجعة حالة الدفع',
    },
    buildDeepLink: (id) => (id ? `naillix://payments/${id}` : 'naillix://payments'),
  },
  'payment.refund_requested': {
    category: NotificationCategory.payment,
    en: {
      title: 'Refund request recorded',
      body: 'A refund request has been recorded for your payment. Open Naillix to track progress.',
      emailSubject: 'Naillix — Refund request recorded',
    },
    ar: {
      title: 'تم تسجيل طلب الاسترداد',
      body: 'تم تسجيل طلب استرداد لمبلغ الدفع. افتح تطبيق Naillix لمتابعة الحالة.',
      emailSubject: 'Naillix — تم تسجيل طلب الاسترداد',
    },
    buildDeepLink: (id) => (id ? `naillix://payments/${id}` : 'naillix://payments'),
  },
  'payment.refund_completed': {
    category: NotificationCategory.payment,
    en: {
      title: 'Refund confirmed',
      body: 'Your payment refund has been confirmed. Open Naillix to view updated billing details.',
      emailSubject: 'Naillix — Refund confirmed',
    },
    ar: {
      title: 'تم تأكيد الاسترداد',
      body: 'تم تأكيد استرداد المبلغ. افتح تطبيق Naillix لمراجعة تفاصيل الفواتير.',
      emailSubject: 'Naillix — تم تأكيد الاسترداد',
    },
    buildDeepLink: (id) => (id ? `naillix://payments/${id}` : 'naillix://payments'),
  },
  'payment.receipt_available': {
    category: NotificationCategory.payment,
    en: {
      title: 'Invoice receipt ready',
      body: 'Your billing invoice is available in Naillix.',
    },
    ar: {
      title: 'الفاتورة جاهزة',
      body: 'أصبحت فاتورة الدفع متاحة داخل تطبيق Naillix.',
    },
    buildDeepLink: (id) => (id ? `naillix://payments/${id}` : 'naillix://payments'),
  },
  'subscription.activated': {
    category: NotificationCategory.subscription,
    en: {
      title: 'Subscription activated',
      body: 'Your Naillix plan is now active. Open the app to view your active period.',
      emailSubject: 'Naillix — Subscription activated',
    },
    ar: {
      title: 'تم تفعيل الاشتراك',
      body: 'تم تفعيل باقتك في Naillix بنجاح. افتح التطبيق لعرض فترة الاشتراك النشطة.',
      emailSubject: 'Naillix — تم تفعيل الاشتراك',
    },
    buildDeepLink: () => 'naillix://subscriptions',
  },
  'subscription.renewed': {
    category: NotificationCategory.subscription,
    en: {
      title: 'Subscription renewed',
      body: 'Your Naillix subscription period has been renewed following verified payment.',
      emailSubject: 'Naillix — Subscription renewed',
    },
    ar: {
      title: 'تم تجديد الاشتراك',
      body: 'تم تجديد فترة اشتراكك في Naillix بعد تأكيد الدفع.',
      emailSubject: 'Naillix — تم تجديد الاشتراك',
    },
    buildDeepLink: () => 'naillix://subscriptions',
  },
  'subscription.canceled': {
    category: NotificationCategory.subscription,
    en: {
      title: 'Subscription cancellation scheduled',
      body: 'Your subscription will remain active until the end of the current billing period.',
      emailSubject: 'Naillix — Subscription canceled',
    },
    ar: {
      title: 'تم جدولة إلغاء الاشتراك',
      body: 'سيظل اشتراكك نشطًا حتى نهاية فترة الفوترة الحالية دون تجديد تلقائي.',
      emailSubject: 'Naillix — إلغاء الاشتراك',
    },
    buildDeepLink: () => 'naillix://subscriptions',
  },
  'subscription.expired': {
    category: NotificationCategory.subscription,
    en: {
      title: 'Subscription expired',
      body: 'Your Naillix subscription period has ended. Open the app if you wish to renew.',
      emailSubject: 'Naillix — Subscription expired',
    },
    ar: {
      title: 'انتهت صلاحية الاشتراك',
      body: 'انتهت فترة اشتراكك في Naillix. افتح التطبيق إذا رغبت في التجديد.',
      emailSubject: 'Naillix — انتهت صلاحية الاشتراك',
    },
    buildDeepLink: () => 'naillix://subscriptions',
  },
  'subscription.expiring': {
    category: NotificationCategory.subscription,
    en: {
      title: 'Subscription ending soon',
      body: 'Your current Naillix subscription period will end soon. Open the app to manage your plan.',
      emailSubject: 'Naillix — Subscription ending soon',
    },
    ar: {
      title: 'اشتراكك ينتهي قريبًا',
      body: 'توشك فترة اشتراكك الحالية في Naillix على الانتهاء. افتح التطبيق لإدارة باقتك.',
      emailSubject: 'Naillix — اشتراكك ينتهي قريبًا',
    },
    buildDeepLink: () => 'naillix://subscriptions',
  },
  'subscription.renewal_failed': {
    category: NotificationCategory.subscription,
    en: {
      title: 'Subscription payment failed',
      body: 'We could not complete your subscription payment. Open Naillix to review billing.',
      emailSubject: 'Naillix — Subscription payment failed',
    },
    ar: {
      title: 'تعذر دفع تجديد الاشتراك',
      body: 'لم نتمكن من إتمام دفع الاشتراك. افتح تطبيق Naillix لمراجعة وسيلة الدفع.',
      emailSubject: 'Naillix — تعذر دفع الاشتراك',
    },
    buildDeepLink: () => 'naillix://subscriptions',
  },
  'settlement.earning_recorded': {
    category: NotificationCategory.settlement,
    en: {
      title: 'Consultation earning recorded',
      body: 'A completed consultation earning has been recorded in your financial ledger.',
    },
    ar: {
      title: 'تم تسجيل مستحقات استشارة',
      body: 'تم تسجيل مستحقات استشارة مكتملة في السجل المالي لحسابك.',
    },
    buildDeepLink: (id) => (id ? `naillix://settlements/${id}` : 'naillix://settlements'),
  },
  'settlement.prepared': {
    category: NotificationCategory.settlement,
    en: {
      title: 'Settlement batch prepared',
      body: 'A doctor settlement batch has been prepared and is awaiting financial review.',
      emailSubject: 'Naillix — Settlement batch prepared',
    },
    ar: {
      title: 'تم تجهيز دفعة التسوية المالية',
      body: 'تم إعداد دفعة تسوية لمستحقاتك وهي بانتظار المراجعة المالية.',
      emailSubject: 'Naillix — تم تجهيز دفعة التسوية',
    },
    buildDeepLink: (id) => (id ? `naillix://settlements/${id}` : 'naillix://settlements'),
  },
  'settlement.approved': {
    category: NotificationCategory.settlement,
    en: {
      title: 'Settlement approved',
      body: 'Your doctor settlement batch has been approved for payout processing.',
      emailSubject: 'Naillix — Settlement approved',
    },
    ar: {
      title: 'تمت الموافقة على التسوية المالية',
      body: 'تم اعتماد دفعة التسوية الخاصة بك لمعالجة الصرف.',
      emailSubject: 'Naillix — تمت الموافقة على التسوية',
    },
    buildDeepLink: (id) => (id ? `naillix://settlements/${id}` : 'naillix://settlements'),
  },
  'settlement.paid': {
    category: NotificationCategory.settlement,
    en: {
      title: 'Settlement payout recorded',
      body: 'Your settlement batch status has been updated to paid. Open Naillix to inspect the settlement summary.',
      emailSubject: 'Naillix — Settlement status updated to paid',
    },
    ar: {
      title: 'تم تحديث حالة التسوية إلى مدفوعة',
      body: 'تم تحديث حالة دفعة التسوية إلى مدفوعة. افتح تطبيق Naillix لمراجعة الملخص.',
      emailSubject: 'Naillix — تحديث حالة التسوية المالية',
    },
    buildDeepLink: (id) => (id ? `naillix://settlements/${id}` : 'naillix://settlements'),
  },
  'settlement.failed': {
    category: NotificationCategory.settlement,
    en: {
      title: 'Settlement payout requires attention',
      body: 'A payout attempt for your settlement batch failed and is scheduled for review or retry.',
      emailSubject: 'Naillix — Settlement payout failed',
    },
    ar: {
      title: 'تعذر صرف دفعة التسوية',
      body: 'فشلت محاولة صرف دفعة التسوية الخاصة بك وسيتم مراجعتها أو إعادة المحاولة.',
      emailSubject: 'Naillix — تعذر صرف دفعة التسوية',
    },
    buildDeepLink: (id) => (id ? `naillix://settlements/${id}` : 'naillix://settlements'),
  },
  'settlement.review_required': {
    category: NotificationCategory.settlement,
    en: {
      title: 'Financial review required',
      body: 'A financial ledger item requires review before settlement release.',
    },
    ar: {
      title: 'مطلوب مراجعة مالية',
      body: 'يتطلب أحد بنود السجل المالي مراجعة قبل صرف التسوية.',
    },
    buildDeepLink: (id) => (id ? `naillix://settlements/${id}` : 'naillix://settlements'),
  },
  'settlement.bank_changed': {
    category: NotificationCategory.security,
    en: {
      title: 'Payout bank details updated',
      body: 'Your masked payout bank details were updated. If you did not make this change, contact support immediately.',
      emailSubject: 'Naillix Security Alert — Payout bank details changed',
    },
    ar: {
      title: 'تم تحديث بيانات الحساب البنكي',
      body: 'تم تحديث بيانات الحساب البنكي المرتبط بصرف المستحقات. إذا لم تقم بذلك، تواصل مع الدعم فورًا.',
      emailSubject: 'تنبيه أمني من Naillix — تم تغيير بيانات الحساب البنكي',
    },
    buildDeepLink: () => 'naillix://settlements',
  },
  'admin.new_doctor_application': {
    category: NotificationCategory.admin,
    en: {
      title: 'New doctor verification application',
      body: 'A doctor submitted verification documents for administrative review.',
    },
    ar: {
      title: 'طلب توثيق طبيب جديد',
      body: 'قدّم أحد الأطباء مستندات التوثيق للمراجعة الإدارية.',
    },
    buildDeepLink: (id) =>
      id ? `naillix://admin/verification/${id}` : 'naillix://admin/verification',
  },
  'admin.payment_reconciliation_required': {
    category: NotificationCategory.admin,
    en: {
      title: 'Payment reconciliation required',
      body: 'A payment transaction was flagged for administrative reconciliation.',
    },
    ar: {
      title: 'مطلوب تسوية ومراجعة عملية دفع',
      body: 'تم تحديد عملية دفع تتطلب المراجعة والمطابقة الإدارية.',
    },
    buildDeepLink: (id) => (id ? `naillix://admin/payments/${id}` : 'naillix://admin/payments'),
  },
  'admin.settlement_review_required': {
    category: NotificationCategory.admin,
    en: {
      title: 'Settlement discrepancy flagged',
      body: 'A financial settlement record was flagged for administrative review.',
    },
    ar: {
      title: 'تنبيه مراجعة تسوية مالية',
      body: 'تم تسجيل ملاحظة على تسوية مالية تتطلب مراجعة إدارية.',
    },
    buildDeepLink: (id) =>
      id ? `naillix://admin/settlements/${id}` : 'naillix://admin/settlements',
  },
  'admin.refund_requested': {
    category: NotificationCategory.admin,
    en: {
      title: 'Refund request logged',
      body: 'A payment refund request requires administrative tracking.',
    },
    ar: {
      title: 'تم تسجيل طلب استرداد جديد',
      body: 'يوجد طلب استرداد مالي مسجل يتطلب المتابعة الإدارية.',
    },
    buildDeepLink: (id) => (id ? `naillix://admin/payments/${id}` : 'naillix://admin/payments'),
  },
};

@Injectable()
export class NotificationTemplateService {
  render(
    templateKey: NotificationTemplateKey,
    locale: string | null | undefined,
    params: SafeTemplateParams = {},
    resourceId?: string | null,
  ): RenderedNotificationContent {
    const entry = TEMPLATES[templateKey];
    if (!entry) {
      throw new BadRequestException(`Unknown notification template: ${String(templateKey)}`);
    }

    this.validateSafeParams(params);

    // Approved fallback: Arabic ('ar') when requested, otherwise English ('en')
    const resolvedLocale: LocaleCode = locale === LocaleCode.ar ? LocaleCode.ar : LocaleCode.en;
    const copy = resolvedLocale === LocaleCode.ar ? entry.ar : entry.en;

    const title = this.substitute(copy.title, params);
    const body = this.substitute(copy.body, params);
    const emailSubject = copy.emailSubject ? this.substitute(copy.emailSubject, params) : undefined;
    const emailBody = copy.emailBody
      ? this.substitute(copy.emailBody, params)
      : emailSubject
        ? body
        : undefined;

    return {
      locale: resolvedLocale,
      templateKey,
      category: entry.category,
      title,
      body,
      emailSubject,
      emailBody,
      deepLink: entry.buildDeepLink(resourceId),
    };
  }

  validateSafeParams(params: SafeTemplateParams): void {
    for (const [key, value] of Object.entries(params)) {
      if (DISALLOWED_PARAM_KEYS.has(key)) {
        throw new BadRequestException(`Disallowed sensitive notification parameter: ${key}`);
      }
      if (value === undefined) continue;
      const str = String(value);
      if (str.length > 160) {
        throw new BadRequestException(`Notification parameter "${key}" exceeds max length`);
      }
      if (/https?:\/\//i.test(str)) {
        throw new BadRequestException(
          `External URLs are not permitted in notification parameter "${key}"`,
        );
      }
    }
  }

  private substitute(template: string, params: SafeTemplateParams): string {
    return template.replace(/\{\{(\w+)\}\}/g, (_match, key: string) => {
      const val = params[key];
      return val === undefined ? '' : String(val);
    });
  }
}
