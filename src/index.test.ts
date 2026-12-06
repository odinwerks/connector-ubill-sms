import nock from 'nock';

import { ConnectorError, TemplateType } from '@logto/connector-kit';
import { afterEach, describe, expect, it, vi } from 'vitest';

import createConnector from './index.js';

const apiUrl = 'https://api.ubill.dev/v1/sms/send';
const mockedConfig = {
  apiKey: '<api-key>',
  brandId: '12345',
  apiUrl,
};

const getConfig = vi.fn().mockResolvedValue(mockedConfig);

const testTemplates = [{ usageType: 'Generic', content: 'Your verification code is {{code}}.' }];

describe('Ubill SMS connector', () => {
  afterEach(() => {
    nock.cleanAll();
  });

  it('init without throwing errors', async () => {
    await expect(createConnector({ getConfig })).resolves.not.toThrow();
  });

  it('sends the rendered message body to the Ubill API', async () => {
    const url = new URL(apiUrl);
    const mockedPost = nock(url.origin)
      .post(url.pathname, (body) => {
        expect(body).toMatchObject({
          brandID: 12_345,
          numbers: [995_591_234_567],
          text: 'Your verification code is 123456. The code will remain active for 10 minutes.',
          stopList: false,
        });
        return true;
      })
      .reply(200, { statusID: 0, smsID: 'sms-1', message: 'OK' });

    const connector = await createConnector({ getConfig });
    await connector.sendMessage(
      {
        to: '+995591234567',
        type: TemplateType.Generic,
        payload: { code: '123456' },
      },
      {
        ...mockedConfig,
        templates: [
          { usageType: 'SignIn', content: 'code {{code}}' },
          { usageType: 'Register', content: 'code {{code}}' },
          { usageType: 'ForgotPassword', content: 'code {{code}}' },
          {
            usageType: 'Generic',
            content:
              'Your verification code is {{code}}. The code will remain active for 10 minutes.',
          },
        ],
      }
    );

    expect(mockedPost.isDone()).toBe(true);
  });

  it('renders localized `{{t.key}}` placeholders from `config.translations`', async () => {
    const url = new URL(apiUrl);
    const mockedPost = nock(url.origin)
      .post(url.pathname, (body) => {
        expect(body).toMatchObject({ text: 'გამარჯობა 123456' });
        return true;
      })
      .reply(200, { statusID: 0, smsID: 'sms-2', message: 'OK' });

    const connector = await createConnector({ getConfig });
    await connector.sendMessage(
      {
        to: '+995591234567',
        type: TemplateType.Generic,
        payload: { code: '123456', locale: 'ka' },
      },
      {
        ...mockedConfig,
        translations: { ka: { greeting: 'გამარჯობა' } },
        templates: [
          { usageType: 'Register', content: 'code {{code}}' },
          { usageType: 'SignIn', content: 'code {{code}}' },
          { usageType: 'ForgotPassword', content: 'code {{code}}' },
          { usageType: 'Generic', content: '{{t.greeting}} {{code}}' },
        ],
      }
    );

    expect(mockedPost.isDone()).toBe(true);
  });

  it('falls back to the first available language when the requested locale has no exact match', async () => {
    const url = new URL(apiUrl);
    const mockedPost = nock(url.origin)
      .post(url.pathname, (body) => {
        expect(body).toMatchObject({ text: 'გამარჯობა 123456' });
        return true;
      })
      .reply(200, { statusID: 0, smsID: 'sms-3', message: 'OK' });

    const connector = await createConnector({ getConfig });
    await connector.sendMessage(
      {
        to: '+995591234567',
        type: TemplateType.Generic,
        payload: { code: '123456', locale: 'ka-GE' },
      },
      {
        ...mockedConfig,
        translations: { ka: { greeting: 'გამარჯობა' } },
        templates: [
          { usageType: 'Register', content: 'code {{code}}' },
          { usageType: 'SignIn', content: 'code {{code}}' },
          { usageType: 'ForgotPassword', content: 'code {{code}}' },
          { usageType: 'Generic', content: '{{t.greeting}} {{code}}' },
        ],
      }
    );

    expect(mockedPost.isDone()).toBe(true);
  });

  it('falls back to the Generic template when the requested type is not configured', async () => {
    const url = new URL(apiUrl);
    const mockedPost = nock(url.origin)
      .post(url.pathname, (body) => {
        expect(body).toMatchObject({
          text: 'Your verification code is 123456. The code will remain active for 10 minutes.',
        });
        return true;
      })
      .reply(200, { statusID: 0, smsID: 'sms-4', message: 'OK' });

    const connector = await createConnector({ getConfig });
    await connector.sendMessage(
      {
        to: '+995591234567',
        type: TemplateType.OrganizationInvitation,
        payload: { code: '123456' },
      },
      {
        ...mockedConfig,
        templates: [
          { usageType: 'SignIn', content: 'code {{code}}' },
          { usageType: 'Register', content: 'code {{code}}' },
          { usageType: 'ForgotPassword', content: 'code {{code}}' },
          {
            usageType: 'Generic',
            content:
              'Your verification code is {{code}}. The code will remain active for 10 minutes.',
          },
        ],
      }
    );

    expect(mockedPost.isDone()).toBe(true);
  });

  it.each(['http://api.ubill.dev/v1/sms/send', 'https://user:secret@api.ubill.dev/v1/sms/send'])(
    'rejects unsafe apiUrl %s before sending',
    async (apiUrl) => {
      const connector = await createConnector({ getConfig });

      await expect(
        connector.sendMessage(
          {
            to: '+995591234567',
            type: TemplateType.Generic,
            payload: { code: '123456' },
          },
          { ...mockedConfig, apiUrl, templates: testTemplates }
        )
      ).rejects.toThrow(ConnectorError);
    }
  );

  it.each([
    'https://127.0.0.1:9/v1/sms/send',
    'https://evil.example.com/v1/sms/send',
    'https://api.ubill.dev.evil.example/v1/sms/send',
  ])('rejects an apiUrl outside the Ubill API host %s before sending', async (apiUrl_) => {
    const connector = await createConnector({ getConfig });

    await expect(
      connector.sendMessage(
        {
          to: '+995591234567',
          type: TemplateType.Generic,
          payload: { code: '123456' },
        },
        {
          ...mockedConfig,
          apiUrl: apiUrl_,
          templates: testTemplates,
        }
      )
    ).rejects.toThrow(ConnectorError);
  });

  it('does not echo the upstream response body on API errors', async () => {
    const url = new URL(apiUrl);
    nock(url.origin).post(url.pathname).reply(500, 'provider internal detail');

    const connector = await createConnector({ getConfig });
    const error = await connector
      .sendMessage(
        {
          to: '+995591234567',
          type: TemplateType.Generic,
          payload: { code: '123456' },
        },
        { ...mockedConfig, templates: testTemplates }
      )
      .catch((error_: unknown) => error_);

    if (!(error instanceof ConnectorError)) {
      throw new TypeError('Expected a ConnectorError');
    }

    expect(error.message).toContain('status 500');
    expect(error.message).not.toContain('provider internal detail');
  });
});
