import { assert } from '@silverhand/essentials';
import { got, HTTPError } from 'got';

import type {
  GetConnectorConfig,
  SendMessageFunction,
  CreateConnector,
  SmsConnector,
} from '@logto/connector-kit';
import {
  ConnectorError,
  ConnectorErrorCodes,
  validateConfig,
  ConnectorType,
  getLocalizedPayload,
  replaceSendMessageHandlebars,
  TemplateType,
} from '@logto/connector-kit';

import { defaultMetadata } from './constant.js';
import { assertSafeApiUrl, getSsrfAgents, stripApiKeyOnCrossOriginRedirect } from './ssrf-guard.js';
import type { UbillSmsResponse } from './types.js';
import { ubillSmsConfigGuard } from './types.js';

const sendMessage =
  (getConfig: GetConnectorConfig): SendMessageFunction =>
  async (data, inputConfig) => {
    const { to, type, payload } = data;
    const config = inputConfig ?? (await getConfig(defaultMetadata.id));
    validateConfig(config, ubillSmsConfigGuard);

    const { apiKey, brandId, apiUrl, templates, translations } = config;

    // `apiUrl` comes from connector config: it must be a plain https URL, and the
    // request below must never reach a special-use (private/loopback/link-local)
    // address. The connected socket is checked per hop by the guarded agents.
    assertSafeApiUrl(apiUrl);

    // Find template for the message type, falling back to Generic when the requested type is
    // not configured.
    const template =
      templates.find((templateItem) => templateItem.usageType === type) ??
      templates.find((templateItem) => templateItem.usageType === TemplateType.Generic);

    assert(
      template,
      new ConnectorError(
        ConnectorErrorCodes.TemplateNotFound,
        `Cannot find template for type: ${type}`
      )
    );

    // Resolve the per-locale translation dictionary (`payload.t`) from `config.translations` so
    // that `{{t.key}}` placeholders in the template resolve to the end-user's language. When no
    // translations are configured, this is a backward-compatible no-op (payload unchanged).
    const localizedPayload = getLocalizedPayload(payload, translations);

    // Replace handlebars in template (e.g., {{code}})
    const message = replaceSendMessageHandlebars(template.content, localizedPayload);

    // Validate Georgian phone number
    // eslint-disable-next-line unicorn/prefer-string-replace-all -- `replaceAll` requires `lib: es2021`; this connector targets ES2020.
    const cleanedPhone = to.replace(/\D/g, ''); // Remove non-digits
    const isGeorgian = /^995\d{9}$/.test(cleanedPhone);

    if (!isGeorgian) {
      throw new ConnectorError(
        ConnectorErrorCodes.InvalidConfig,
        `Only Georgian phone numbers (+995) are supported. Received: ${to}`
      );
    }

    // Prepare Ubill API request
    const body = {
      brandID: Number.parseInt(brandId, 10),
      numbers: [Number.parseInt(cleanedPhone, 10)],
      text: message,
      stopList: false,
    };

    try {
      const response = await got.post<UbillSmsResponse>(apiUrl, {
        agent: getSsrfAgents(),
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          key: apiKey,
        },
        hooks: {
          beforeRedirect: [stripApiKeyOnCrossOriginRedirect],
        },
        json: body,
        responseType: 'json',
      });

      const result = response.body;

      // Check if successful (statusID 0 indicates success)
      if (result.statusID === 0) {
        return response;
      }
      // Do not echo `result.message` (upstream response body content) into the
      // thrown error; the numeric status is enough to triage.
      throw new ConnectorError(
        ConnectorErrorCodes.General,
        `Ubill API error (statusID: ${result.statusID})`
      );
    } catch (error: unknown) {
      if (error instanceof HTTPError) {
        // Do not echo the upstream response body into the thrown error: it can
        // carry provider internals. The status code is enough to triage.
        throw new ConnectorError(
          ConnectorErrorCodes.General,
          `Ubill API request failed with status ${error.response.statusCode}`
        );
      }

      // Re-throw ConnectorError instances
      if (error instanceof ConnectorError) {
        throw error;
      }

      throw new ConnectorError(
        ConnectorErrorCodes.General,
        error instanceof Error ? error.message : String(error)
      );
    }
  };

const createUbillSmsConnector: CreateConnector<SmsConnector> = async ({ getConfig }) => {
  return {
    metadata: defaultMetadata,
    type: ConnectorType.Sms,
    configGuard: ubillSmsConfigGuard,
    sendMessage: sendMessage(getConfig),
  };
};

export default createUbillSmsConnector;
