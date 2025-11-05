import { SecurityValidator, SessionLimiter } from '../utils/security';
import { BrowserAction } from '../utils/types';

describe('SecurityValidator', () => {
  describe('validateActions', () => {
    it('should accept valid actions', () => {
      const validator = new SecurityValidator();
      const actions: BrowserAction[] = [
        { type: 'goto', url: 'https://example.com' },
        { type: 'screenshot', fullPage: true }
      ];

      expect(() => validator.validateActions(actions)).not.toThrow();
    });

    it('should reject forbidden action types', () => {
      const validator = new SecurityValidator();
      const actions: any[] = [
        { type: 'evaluate', code: 'alert(1)' }
      ];

      expect(() => validator.validateActions(actions)).toThrow('Forbidden action type: evaluate');
    });

    it('should reject invalid action schema', () => {
      const validator = new SecurityValidator();
      const actions: any[] = [
        { type: 'invalidType' }
      ];

      expect(() => validator.validateActions(actions)).toThrow('Invalid action schema');
    });

    it('should accept actions with optional properties', () => {
      const validator = new SecurityValidator();
      const actions: BrowserAction[] = [
        { type: 'fill', selector: 'input', value: 'test' },
        { type: 'click', selector: 'button' },
        { type: 'waitForSelector', selector: '#element', timeout: 5000 }
      ];

      expect(() => validator.validateActions(actions)).not.toThrow();
    });

    it('should reject actions with additional unknown properties', () => {
      const validator = new SecurityValidator();
      const actions: any[] = [
        { type: 'goto', url: 'https://example.com', unknownProp: 'value' }
      ];

      expect(() => validator.validateActions(actions)).toThrow('Invalid action schema');
    });
  });

  describe('domain whitelisting', () => {
    it('should allow whitelisted domains', () => {
      const validator = new SecurityValidator(['example.com', 'test.com']);
      const actions: BrowserAction[] = [
        { type: 'goto', url: 'https://example.com/path' },
        { type: 'goto', url: 'https://test.com' }
      ];

      expect(() => validator.validateActions(actions)).not.toThrow();
    });

    it('should block non-whitelisted domains', () => {
      const validator = new SecurityValidator(['example.com']);
      const actions: BrowserAction[] = [
        { type: 'goto', url: 'https://malicious.com' }
      ];

      expect(() => validator.validateActions(actions)).toThrow('Domain not allowed: malicious.com');
    });

    it('should support wildcard domains', () => {
      const validator = new SecurityValidator(['*.example.com']);
      const actions: BrowserAction[] = [
        { type: 'goto', url: 'https://sub.example.com' },
        { type: 'goto', url: 'https://api.example.com' }
      ];

      expect(() => validator.validateActions(actions)).not.toThrow();
    });

    it('should allow exact domain match even with wildcard', () => {
      // *.example.com は example.com でも許可される（endsWith実装のため）
      const validator = new SecurityValidator(['*.example.com']);
      const actions: BrowserAction[] = [
        { type: 'goto', url: 'https://example.com' }
      ];

      expect(() => validator.validateActions(actions)).not.toThrow();
    });

    it('should allow all domains when whitelist is empty', () => {
      const validator = new SecurityValidator([]);
      const actions: BrowserAction[] = [
        { type: 'goto', url: 'https://any-domain.com' },
        { type: 'goto', url: 'https://another-domain.org' }
      ];

      expect(() => validator.validateActions(actions)).not.toThrow();
    });
  });

  describe('maskSensitiveData', () => {
    it('should mask passwords in strings', () => {
      const data = 'password=secret123';
      const masked = SecurityValidator.maskSensitiveData(data);
      expect(masked).toBe('password=***');
    });

    it('should mask email addresses', () => {
      const data = 'user@example.com sent a message';
      const masked = SecurityValidator.maskSensitiveData(data);
      expect(masked).toContain('***@example.com');
    });

    it('should mask credit card numbers', () => {
      const data = '1234 5678 9012 3456';
      const masked = SecurityValidator.maskSensitiveData(data);
      expect(masked).toBe('****-****-****-****');
    });

    it('should mask AWS access keys', () => {
      const data = 'AKIAIOSFODNN7EXAMPLE';
      const masked = SecurityValidator.maskSensitiveData(data);
      expect(masked).toBe('AKIA****************');
    });

    it('should mask sensitive object properties', () => {
      const data = {
        username: 'john',
        password: 'secret',
        token: 'abc123',
        publicData: 'visible'
      };
      const masked = SecurityValidator.maskSensitiveData(data);

      expect(masked.username).toBe('john');
      expect(masked.password).toBe('***');
      expect(masked.token).toBe('***');
      expect(masked.publicData).toBe('visible');
    });

    it('should handle nested objects', () => {
      const data = {
        user: {
          name: 'john',
          credentials: {
            password: 'secret'
          }
        }
      };
      const masked = SecurityValidator.maskSensitiveData(data);

      expect(masked.user.name).toBe('john');
      expect(masked.user.credentials.password).toBe('***');
    });

    it('should handle arrays', () => {
      const data = ['password=secret', 'public data'];
      const masked = SecurityValidator.maskSensitiveData(data);

      expect(masked[0]).toBe('password=***');
      expect(masked[1]).toBe('public data');
    });
  });
});

describe('SessionLimiter', () => {
  describe('session management', () => {
    it('should allow sessions up to the limit', () => {
      const limiter = new SessionLimiter(2);

      expect(limiter.canCreateSession()).toBe(true);
      limiter.addSession('session1');

      expect(limiter.canCreateSession()).toBe(true);
      limiter.addSession('session2');

      expect(limiter.canCreateSession()).toBe(false);
    });

    it('should throw error when limit is exceeded', () => {
      const limiter = new SessionLimiter(1);
      limiter.addSession('session1');

      expect(() => limiter.addSession('session2')).toThrow('Session limit reached: 1');
    });

    it('should free up slots when sessions are removed', () => {
      const limiter = new SessionLimiter(2);
      limiter.addSession('session1');
      limiter.addSession('session2');

      expect(limiter.canCreateSession()).toBe(false);

      limiter.removeSession('session1');
      expect(limiter.canCreateSession()).toBe(true);
    });

    it('should track active session count', () => {
      const limiter = new SessionLimiter(5);

      expect(limiter.getActiveSessionCount()).toBe(0);

      limiter.addSession('session1');
      expect(limiter.getActiveSessionCount()).toBe(1);

      limiter.addSession('session2');
      expect(limiter.getActiveSessionCount()).toBe(2);

      limiter.removeSession('session1');
      expect(limiter.getActiveSessionCount()).toBe(1);
    });

    it('should handle removing non-existent sessions gracefully', () => {
      const limiter = new SessionLimiter(3);
      limiter.addSession('session1');

      expect(() => limiter.removeSession('nonexistent')).not.toThrow();
      expect(limiter.getActiveSessionCount()).toBe(1);
    });
  });
});
