import { canUseWhatsApp } from '../lib/commercial-permissions';
import { prisma } from '../lib/prisma';

async function main() {
  const allowed = await canUseWhatsApp('8e32d045-aa93-4e4d-acfb-f69ece9143b5');
  console.log('canUseWhatsApp result:', allowed);
}

main().catch(console.error).finally(() => prisma.$disconnect());
