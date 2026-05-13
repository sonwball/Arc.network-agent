import 'dotenv/config';

export function getCircleConfigStatus() {
  return {
    kitKeyConfigured: Boolean(process.env.CIRCLE_KIT_KEY),
    apiKeyConfigured: Boolean(process.env.CIRCLE_API_KEY),
    entitySecretConfigured: Boolean(process.env.CIRCLE_ENTITY_SECRET),
    webhookSecretConfigured: Boolean(process.env.CIRCLE_WEBHOOK_SECRET),
  };
}

export async function getAppKitStatus() {
  const { AppKit } = await import('@circle-fin/app-kit');
  const kit = new AppKit();
  const operations = ['bridge', 'swap', 'unifiedBalance'];
  const supported = {};

  for (const operation of operations) {
    try {
      supported[operation] = kit.getSupportedChains(operation).map((chain) => ({
        name: chain.name,
        type: chain.type,
      }));
    } catch (error) {
      supported[operation] = { error: error.message };
    }
  }

  return {
    configured: getCircleConfigStatus(),
    supported,
  };
}
