import { TestBed } from '@angular/core/testing';

import { OtpVerificationComponent } from './otp-verification.component';

describe('OtpVerificationComponent', () => {
  it('emits the entered code without logging it or the form state', () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => undefined),
    );
    try {
      TestBed.configureTestingModule({ imports: [OtpVerificationComponent] });
      const fixture = TestBed.createComponent(OtpVerificationComponent);
      fixture.detectChanges();
      const component = fixture.componentInstance as any;
      const emitted: string[] = [];
      component.verify.subscribe((code: string) => emitted.push(code));

      '482915'.split('').forEach((digit, i) => component.otpForm.get(`digit${i}`).setValue(digit));
      component.onSubmit();

      expect(emitted).toEqual(['482915']);
      for (const spy of spies) expect(spy).not.toHaveBeenCalled();
      fixture.destroy();
    } finally {
      spies.forEach((spy) => spy.mockRestore());
    }
  });
});
