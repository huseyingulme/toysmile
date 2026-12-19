import { warmImageVariants } from '../services/imageOptimizer.js';

const widths = process.argv.slice(2).map(Number).filter((n) => Number.isFinite(n));
const result = await warmImageVariants(widths.length > 0 ? widths : [240, 480]);
console.log(
  `Görsel ön-ısıtma tamamlandı: ${result.total} kaynak dosya tarandı, ${result.generated} varyant üretildi.`,
);
