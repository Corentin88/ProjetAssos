import { ApiProperty, type ApiPropertyOptions } from '@nestjs/swagger';
import { getMetadataStorage } from 'class-validator';
import type { ValidationMetadata } from 'class-validator/types/metadata/ValidationMetadata.js';
import type { MetadataStorage } from 'class-transformer/types/MetadataStorage.js';
import { createRequire } from 'node:module';

// Registre des @Type() : même instance que celle de ValidationPipe, qui charge class-transformer en CommonJS.
const { defaultMetadataStorage } = createRequire(import.meta.url)('class-transformer/cjs/storage.js') as {
  defaultMetadataStorage: MetadataStorage;
};

/**
 * Décrit les DTO à partir de leurs règles class-validator, sans les annoter un par un.
 *
 * Les validations restent la seule source de vérité : le schéma OpenAPI d'un champ (type, longueur,
 * bornes, valeurs permises, format, imbrication) est déduit des décorateurs réellement appliqués.
 * Un champ portant @ValidateIf ou @IsOptional n'est jamais « obligatoire » au sens d'OpenAPI : il est
 * facultatif ou seulement requis dans certains cas, précisés alors dans la description de la route.
 * Un champ initialisé dans la classe (ex. `days = 30`) est facultatif et sa valeur par défaut est publiée.
 */

type Schema = Record<string, unknown>;
type Constructor = abstract new (...args: never[]) => object;

const formats: Record<string, Schema> = {
  isString: { type: 'string' },
  isBoolean: { type: 'boolean' },
  isInt: { type: 'integer' },
  isNumber: { type: 'number' },
  isEmail: { type: 'string', format: 'email' },
  isUuid: { type: 'string', format: 'uuid' },
  isIso8601: { type: 'string', format: 'date-time' },
  isObject: { type: 'object' },
};

/** Traduit les règles d'un champ en schéma ; `each` désigne les règles appliquées à chaque élément d'un tableau. */
function describeRules(rules: ValidationMetadata[]) {
  const value: Schema = {};
  const item: Schema = {};
  let array = false;
  for (const rule of rules) {
    const target = rule.each ? item : value;
    const [first, second] = (rule.constraints ?? []) as unknown[];
    if (rule.each) array = true;
    switch (rule.name) {
      case 'isArray': array = true; break;
      case 'arrayMaxSize': value.maxItems = first; break;
      case 'arrayMinSize': value.minItems = first; break;
      case 'arrayUnique': value.uniqueItems = true; break;
      case 'maxLength': target.maxLength = first; break;
      case 'minLength': target.minLength = first; break;
      case 'length': target.minLength = first; if (second !== undefined) target.maxLength = second; break;
      case 'min': target.minimum = first; break;
      case 'max': target.maximum = first; break;
      case 'isNotEmpty': if (target.type === 'string' || target.type === undefined) target.minLength ??= 1; break;
      case 'matches': if (first instanceof RegExp) { target.type ??= 'string'; target.pattern = first.source; } break;
      case 'isIn': target.enum = [...(first as unknown[])]; break;
      // Pour un enum TypeScript, class-validator range la liste des valeurs en second paramètre.
      case 'isEnum': target.enum = [...((second as unknown[] | undefined) ?? Object.values(first as object))]; break;
      case 'equals': target.enum = [first]; break;
      default:
        if (rule.name && formats[rule.name]) Object.assign(target, { ...formats[rule.name], ...target });
    }
  }
  for (const schema of [value, item])
    if (Array.isArray(schema.enum) && !schema.type) {
      const kinds = new Set(schema.enum.map(entry => typeof entry));
      if (kinds.size === 1)
        schema.type = kinds.has('number')
          ? (schema.enum.every(Number.isInteger) ? 'integer' : 'number')
          : kinds.has('boolean') ? 'boolean' : 'string';
    }
  return { value, item, array };
}

/** Classe imbriquée déclarée par @Type(() => Classe), à l'exclusion des conversions primitives (Number, String…). */
function nestedClass(target: Constructor, property: string) {
  const type = defaultMetadataStorage.findTypeMetadata(target, property)?.typeFunction() as unknown;
  return typeof type === 'function' && ![Number, String, Boolean, Date, Object, Array].includes(type as never)
    ? (type as Constructor)
    : undefined;
}

function propertyOptions(target: Constructor, property: string, rules: ValidationMetadata[], defaults: object): ApiPropertyOptions {
  const { value, item, array } = describeRules(rules.filter(rule => rule.type === 'customValidation'));
  const optional = rules.some(rule => rule.type === 'conditionalValidation');
  const initial = (defaults as Record<string, unknown>)[property];
  const nested = rules.some(rule => rule.type === 'nestedValidation') ? nestedClass(target, property) : undefined;
  const required = !optional && initial === undefined;
  const common = { required, ...(initial !== undefined ? { default: initial } : {}) };
  if (array) {
    const items = nested ? { type: nested } : { type: (item.type as string | undefined) ?? 'string', ...item };
    const { type: itemType, ...itemRules } = items as Schema & { type: unknown };
    return { ...common, ...value, type: itemType as never, isArray: true, ...itemRules } as ApiPropertyOptions;
  }
  if (nested) return { ...common, type: nested } as ApiPropertyOptions;
  return { ...common, type: (value.type as string | undefined) ?? 'string', ...value } as ApiPropertyOptions;
}

let documented = false;

/**
 * Applique @ApiProperty à toutes les classes validées. Appelé une seule fois, juste avant la première génération
 * de la spécification : les décorateurs ne sont jamais posés tant que la documentation n'est pas demandée.
 * Les classes parentes sont traitées avant leurs dérivées, car @nestjs/swagger recopie la liste des
 * propriétés héritées au moment où l'enfant est décrit.
 */
export function documentValidatedClasses() {
  if (documented) return;
  documented = true;
  const byClass = new Map<Constructor, ValidationMetadata[]>();
  const storage = getMetadataStorage() as unknown as { validationMetadatas: Map<Constructor, ValidationMetadata[]> };
  for (const [target, rules] of storage.validationMetadatas) byClass.set(target, rules);
  const depth = (target: Constructor) => {
    let level = 0;
    for (let parent = Object.getPrototypeOf(target); parent && parent !== Function.prototype; parent = Object.getPrototypeOf(parent)) level++;
    return level;
  };
  for (const target of [...byClass.keys()].sort((a, b) => depth(a) - depth(b))) {
    let defaults: object = {};
    try {
      defaults = Reflect.construct(target, []) as object;
    } catch {
      // Classe non instanciable sans argument : aucune valeur par défaut à publier.
    }
    const byProperty = new Map<string, ValidationMetadata[]>();
    for (const rule of byClass.get(target)!) byProperty.set(rule.propertyName, [...(byProperty.get(rule.propertyName) ?? []), rule]);
    for (const [property, rules] of byProperty)
      ApiProperty(propertyOptions(target, property, rules, defaults))(target.prototype, property);
  }
}
