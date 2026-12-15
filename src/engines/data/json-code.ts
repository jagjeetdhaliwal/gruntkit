import { ToolError, type Engine } from '../../registry.ts';
import { empty, JS_BUILTINS, JS_KEYWORDS, observe, parseWithLiterals, type Shape } from './json-infer.ts';
import { describeJsonError } from './json-tools.ts';
import { maxOf } from '../extremes.ts';

// Types for other languages from a sample JSON document. The shape inference is the one
// json-to-typescript uses; here it becomes a small model (objects, fields, type references)
// that one printer per language writes out.

export const CODE_LANGUAGES = ['go', 'rust', 'python', 'pydantic', 'java', 'kotlin', 'csharp', 'swift', 'dart', 'zod', 'php'] as const;
type Language = (typeof CODE_LANGUAGES)[number];

type Base =
  | { k: 'string' } | { k: 'int' } | { k: 'bool' }
  /** `big`: integers beyond 64 bits were seen among the fractions, which an exact JSON reader hands over as big integers. */
  | { k: 'float'; big?: true }
  /** Integers beyond the signed 64-bit range, with the smallest and largest seen. */
  | { k: 'bigint'; min: bigint; max: bigint }
  /** Nothing known, or several kinds of value; `options` lists them when the language can say "one of". */
  | { k: 'any'; options: TypeRef[] }
  | { k: 'object'; name: string }
  | { k: 'array'; item: TypeRef };

interface TypeRef { base: Base; nullable: boolean }

interface Field {
  key: string;
  /** The identifier in the target language. */
  name: string;
  type: TypeRef;
  /** Missing from some of the sample objects. */
  optional: boolean;
}

interface ObjectType { name: string; fields: Field[]; children: string[] }

interface Model {
  /** Every object type, parents before children. */
  objects: ObjectType[];
  root: TypeRef;
  /** Type names numbered because the key's own name is a built-in type ("Error2"), for a note. */
  renamed?: string[];
}

// ------------------------------------------------------------- names

function words(key: string): string[] {
  const list = key
    .replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, '$1 $2')
    .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, '$1 $2')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .map((word) => word.toLowerCase());
  if (list.length === 0) return ['field'];
  return /^\p{N}/u.test(list[0]!) ? ['field', ...list] : list;
}

const cap = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);
const pascal = (key: string) => words(key).map(cap).join('');
const camel = (key: string) => words(key).map((word, index) => (index === 0 ? word : cap(word))).join('');
const snake = (key: string) => words(key).join('_');

const GO_INITIALISMS = new Set('ACL API ASCII CPU CSS DNS EOF GUID HTML HTTP HTTPS ID IP JSON LHS QPS RAM RHS RPC SLA SMTP SQL SSH TCP TLS TTL UDP UI UID UUID URI URL UTF8 VM XML XMPP XSRF XSS'.split(' '));
const goName = (key: string) => {
  const name = words(key).map((word) => (GO_INITIALISMS.has(word.toUpperCase()) ? word.toUpperCase() : cap(word))).join('');
  // Only a name starting with an upper-case letter is exported, and encoding/json skips the rest (名前 has no upper case).
  return /^\p{Lu}/u.test(name) ? name : `X${name}`;
};
/** The keys encoding/json accepts as a tag name (its isValidTag); others fall back to the field name. */
const GO_TAG = /^[\p{L}\p{Nd}!#$%&()*+\-./:;<=>?@[\]^_{|}~ ]+$/u;

const PLAIN = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * Dart identifiers are ASCII only (IDENTIFIER_START is a-z, A-Z, _ or $): accents are dropped (ö becomes o)
 * and other letters left out. The JSON key itself is still read and written as it is.
 */
const asciiName = (make: (key: string) => string, fallback: string) => (key: string): string => {
  const name = make(key).normalize('NFD').replace(/\p{M}/gu, '').replace(/[^A-Za-z0-9_$]/g, '');
  if (!name) return fallback;
  return /^[0-9]/.test(name) ? `${fallback}${name}` : name;
};
const set = (list: string) => new Set(list.split(' '));

const RUST_KEYWORDS = set('as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub ref return self static struct super trait true type unsafe use where while abstract become box do final macro override priv try typeof unsized virtual yield');
const PYTHON_KEYWORDS = set('False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield');
const JAVA_KEYWORDS = set('abstract assert boolean break byte case catch char class const continue default do double else enum extends final finally float for goto if implements import instanceof int interface long native new package private protected public return short static strictfp super switch synchronized this throw throws transient try void volatile while true false null var record yield');
const KOTLIN_KEYWORDS = set('as break class continue do else false for fun if in interface is null object package return super this throw true try typealias typeof val var when while');
const SWIFT_KEYWORDS = set('associatedtype class deinit enum extension fileprivate func import init inout internal let open operator private protocol public rethrows static struct subscript typealias var break case continue default defer do else fallthrough for guard if in repeat return switch where while as Any catch false is nil super self Self throw throws true try');
/**
 * Field names a Pydantic model cannot use as they are: BaseModel's own members (some raise, the rest shadow
 * them), the class-based Config, and the names the annotations and defaults refer to, which a field with a
 * default would rebind inside the class body (`float: Optional[float] = None` breaks every later float).
 */
const PYDANTIC_TAKEN = 'construct copy dict from_orm json parse_file parse_obj parse_raw schema schema_json update_forward_refs validate model_computed_fields model_config model_construct model_copy model_dump model_dump_json model_extra model_fields model_fields_set model_json_schema model_parametrized_name model_post_init model_rebuild model_validate model_validate_json model_validate_strings Config str int float bool list Any Optional BaseModel Field ConfigDict'.split(' ');
/**
 * Built-in and standard type names per language. A type named after a key such as "date" or "error" would hide
 * them in the generated file (and in code next to it), so such a type is numbered instead: Date2, Error2.
 */
const BUILTINS: Partial<Record<Language, string[]>> = {
  rust: 'Result Box HashMap Some None Ok Err'.split(' '),
  python: 'Exception BaseException ArithmeticError AssertionError AttributeError KeyError IndexError LookupError NameError OSError RuntimeError StopIteration TypeError ValueError Warning NotImplemented Ellipsis'.split(' '),
  java: 'Integer Short Byte Character Float Number Math StrictMath System Class Enum Exception Error RuntimeException Throwable Thread Override Deprecated SuppressWarnings FunctionalInterface SafeVarargs Iterable Comparable Runnable CharSequence StringBuilder Void Map'.split(' '),
  kotlin: 'Unit Nothing Int Short Byte Float Char Number Array Map Set Pair Triple Comparable Enum Throwable Exception Error Result Lazy Annotation Function Deprecated Suppress OptIn KSerializer Json'.split(' '),
  csharp: 'Int32 Int64 Double Decimal Boolean Byte Char DateTime DateTimeOffset TimeSpan Guid Uri Math Convert Exception Type Array Enum Attribute Nullable Action Func Random Tuple Dictionary JsonSerializerOptions JsonDocument JsonElement Utf8JsonReader Utf8JsonWriter CultureInfo'.split(' '),
  swift: 'Any AnyObject Array Character Dictionary Error Float Int8 Int16 Int32 Int64 UInt UInt8 UInt16 UInt32 UInt64 Never Optional Result Set Substring Void Type Protocol Self Decodable Encodable CodingKey Hashable Equatable Comparable Identifiable Sendable Decoder Encoder DecodingError EncodingError CodingUserInfoKey CustomStringConvertible ExpressibleByIntegerLiteral UTF8 Data Date URL UUID Decimal Locale TimeZone Calendar Measurement IndexPath NSNumber NSObject JSONDecoder JSONEncoder JSONSerialization DateFormatter URLRequest URLSession'.split(' '),
  dart: 'Iterable Iterator DateTime Duration Uri Error Exception FormatException BigInt Record Pattern RegExp Match Symbol StackTrace Future Stream Comparable Enum Sink StringBuffer Runes Invocation Expando Random JsonEncoder JsonDecoder JsonCodec Encoding Codec Converter'.split(' '),
  zod: JS_BUILTINS,
  php: 'Error ErrorException TypeError ValueError ArithmeticError DivisionByZeroError ArgumentCountError AssertionError CompileError ParseError UnhandledMatchError JsonException Throwable Closure Generator DateTime DateTimeImmutable DateTimeInterface DateTimeZone DateInterval DatePeriod ArrayObject ArrayIterator ArrayAccess Iterator IteratorAggregate Traversable Countable Stringable JsonSerializable Serializable stdClass WeakMap WeakReference Fiber SplStack SplQueue SplObjectStorage SplFixedArray SplHeap SplDoublyLinkedList Directory Attribute ReturnTypeWillChange UnitEnum BackedEnum SensitiveParameter AllowDynamicProperties Override InvalidArgumentException RuntimeException LogicException DomainException LengthException OutOfRangeException OutOfBoundsException RangeException OverflowException UnderflowException UnexpectedValueException BadFunctionCallException BadMethodCallException'.split(' '),
};
/**
 * Words the root type cannot be named, matched exactly: the language's reserved words, and lower-case built-in
 * names the output relies on (a Go type named string would change what every string field means).
 */
const ROOT_KEYWORDS: Record<Language, Set<string>> = {
  go: set('break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var any bool byte comparable complex64 complex128 error float32 float64 int int8 int16 int32 int64 rune string uint uint8 uint16 uint32 uint64 uintptr true false iota nil append cap clear close complex copy delete imag len make max min new panic print println real recover big main init'),
  rust: set([...RUST_KEYWORDS, ...'bool char str i8 i16 i32 i64 i128 isize u8 u16 u32 u64 u128 usize f32 f64 serde serde_json'.split(' ')].join(' ')),
  python: set([...PYTHON_KEYWORDS, ...'str int float bool list dict object type dataclass field annotations'.split(' ')].join(' ')),
  pydantic: set([...PYTHON_KEYWORDS, ...'str int float bool list dict object type annotations'.split(' ')].join(' ')),
  java: set([...JAVA_KEYWORDS, 'sealed', 'permits', '_'].join(' ')),
  kotlin: KOTLIN_KEYWORDS,
  csharp: set('abstract as base bool break byte case catch char checked class const continue decimal default delegate do double else enum event explicit extern false finally fixed float for foreach goto if implicit in int interface internal is lock long namespace new null object operator out override params private protected public readonly ref return sbyte sealed short sizeof stackalloc static string struct switch this throw true try typeof uint ulong unchecked unsafe ushort using virtual void volatile while var dynamic record nint nuint'),
  swift: SWIFT_KEYWORDS,
  dart: set('abstract as assert async await break case catch class const continue covariant default deferred do dynamic else enum export extends extension external factory false final finally for Function get hide if implements import in interface is late library mixin new null on operator part required rethrow return set show static super switch sync this throw true try typedef var void while with yield int double num bool'),
  zod: set([...JS_KEYWORDS, 'parseJson', 'stringifyJson'].join(' ')),
  php: new Set(),
};

const DART_KEYWORDS = set('abstract as assert async await break case catch class const continue covariant default deferred do dynamic else enum export extends extension external factory false final finally for Function get hide if implements import in interface is late library mixin new null on operator part required rethrow return set show static super switch sync this throw true try typedef var void while with yield fromJson toJson hashCode runtimeType toString noSuchMethod');

interface Spec {
  /** A field's identifier, before keywords and clashes are dealt with. */
  field(key: string): string;
  keywords?: Set<string>;
  /** A type name from a key. */
  type(key: string): string;
  /** Type names the output already uses. */
  reserved: string[];
  /** Built-in type names a generated type would hide; such a type gets a number, and the output a note. */
  builtins?: string[];
  /** Added to a field name that is a keyword; "_" unless given. */
  suffix?: string;
  /** Keep "one of several kinds" as a union instead of the any type. */
  unions?: boolean;
  /** Integers beyond Number.MAX_SAFE_INTEGER, and not only those beyond 64 bits, need the big-integer type (JavaScript's number is a double). */
  doubles?: boolean;
}

const SPECS: Record<Language, Spec> = {
  go: { field: goName, type: goName, reserved: ['Any', 'String', 'Int', 'Float64', 'Bool', 'Error'] },
  rust: { field: snake, keywords: RUST_KEYWORDS, type: pascal, reserved: ['Value', 'Option', 'Vec', 'String', 'Serialize', 'Deserialize', 'Self'] },
  python: { field: (key) => (PLAIN.test(key) ? key : snake(key)), keywords: set([...PYTHON_KEYWORDS, ...'str int float bool list dict Any Optional dataclass from_dict to_dict'.split(' ')].join(' ')), type: pascal, reserved: ['Any', 'Optional', 'List', 'Dict', 'dataclass', 'None', 'True', 'False'] },
  pydantic: { field: (key) => (PLAIN.test(key) && !key.startsWith('_') ? key : snake(key)), keywords: set([...PYTHON_KEYWORDS, ...PYDANTIC_TAKEN].join(' ')), type: pascal, reserved: ['Any', 'Optional', 'BaseModel', 'Field', 'ConfigDict', 'None', 'True', 'False'] },
  java: { field: camel, keywords: JAVA_KEYWORDS, type: pascal, reserved: ['List', 'String', 'Object', 'Long', 'Double', 'Boolean', 'JsonProperty', 'Record', 'BigInteger'] },
  kotlin: { field: camel, keywords: KOTLIN_KEYWORDS, type: pascal, reserved: ['List', 'String', 'Long', 'Double', 'Boolean', 'Any', 'JsonElement', 'Serializable', 'SerialName', 'BigInteger', 'BigIntegerSerializer', 'EncodeDefault', 'ExperimentalSerializationApi', 'UseSerializers'] },
  // Properties named after object's own members would hide them (warning CS0108).
  csharp: { field: pascal, keywords: set('Equals GetHashCode GetType MemberwiseClone ReferenceEquals ToString'), suffix: 'Value', type: pascal, reserved: ['List', 'String', 'Object', 'JsonPropertyName', 'JsonIgnore', 'JsonIgnoreCondition', 'JsonConverter', 'BigInteger', 'BigIntegerConverter'] },
  swift: { field: camel, keywords: SWIFT_KEYWORDS, type: pascal, reserved: ['String', 'Int', 'Double', 'Bool', 'JSONValue', 'CodingKeys', 'Codable'] },
  dart: { field: asciiName(camel, 'field'), keywords: DART_KEYWORDS, type: asciiName(pascal, 'Type'), reserved: ['List', 'Map', 'String', 'Object', 'Function', 'Type', 'Null', 'Never'] },
  zod: { field: (key) => key, type: pascal, reserved: ['z'], unions: true, doubles: true },
  php: { field: (key) => (PLAIN.test(key) ? key : camel(key)), keywords: set('this'), type: pascal, reserved: 'Array List Self Parent Static Object String Int Float Bool Mixed Iterable Callable Void Null True False Never Match Enum Class Interface Trait Fn Function Namespace Use New Readonly Resource Numeric Exception Empty Isset Unset Eval Exit Die Echo Print Include Require Global Abstract Final Const Clone Declare Default Do Else For Foreach If Switch Case While Var Goto Instanceof Insteadof Or And Xor Catch Try Throw Return Break Continue Extends Implements Private Protected Public Yield Finally Abstract List'.split(' ') },
};

for (const [language, names] of Object.entries(BUILTINS)) SPECS[language as Language].builtins = names;

function buildModel(shape: Shape, rootName: string, spec: Spec): Model {
  const lower = (name: string) => name.toLowerCase();
  const taken = new Set(spec.reserved.map(lower));
  const used = new Set([...spec.reserved, rootName].map(lower));
  // PHP class names ignore case, so there Url would hide URL; elsewhere only the exact name does.
  const caseless = spec === SPECS.php;
  const builtins = new Set((spec.builtins ?? []).map((name) => (caseless ? lower(name) : name)));
  const builtin = (name: string) => builtins.has(caseless ? lower(name) : name);
  const renamed: string[] = [];
  const reserve = (wanted: string): string => {
    let name = wanted;
    for (let n = 2; used.has(lower(name)) || builtin(name); n++) name = `${wanted}${n}`;
    used.add(lower(name));
    if (name !== wanted && (builtin(wanted) || taken.has(lower(wanted)))) renamed.push(`${name} (not ${wanted})`);
    return name;
  };
  const objects: ObjectType[] = [];

  const typeOf = (here: Shape, hint: string, parent: ObjectType | undefined): TypeRef => {
    const kinds: Base[] = [];
    const big = spec.doubles ? here.unsafe : here.big;
    if (here.string) kinds.push({ k: 'string' });
    if (here.fraction) kinds.push(big ? { k: 'float', big: true } : { k: 'float' });
    else if (big) kinds.push({ k: 'bigint', ...big });
    else if (here.integer) kinds.push({ k: 'int' });
    if (here.boolean) kinds.push({ k: 'bool' });
    const several = [here.string, here.integer || here.fraction, here.boolean, here.object, here.items].filter(Boolean).length > 1;
    if (here.object && (!several || spec.unions)) kinds.push({ k: 'object', name: declare(here.object, hint, parent, false) });
    if (here.items && (!several || spec.unions)) kinds.push({ k: 'array', item: typeOf(here.items, `${hint}Item`, parent) });
    if (several) return { base: { k: 'any', options: spec.unions ? kinds.map((base) => ({ base, nullable: false })) : [] }, nullable: here.null };
    return { base: kinds[0] ?? { k: 'any', options: [] }, nullable: here.null };
  };

  const declare = (object: NonNullable<Shape['object']>, wanted: string, parent: ObjectType | undefined, isRoot: boolean): string => {
    const name = isRoot ? wanted : reserve(wanted);
    const declared: ObjectType = { name, fields: [], children: [] };
    objects.push(declared);
    parent?.children.push(name);
    const names = new Set<string>();
    for (const [key, prop] of object.props) {
      let field = spec.field(key);
      if (spec.keywords?.has(field)) field = `${field}${spec.suffix ?? '_'}`;
      if (field === name && spec === SPECS.csharp) field = `${field}Value`;
      const base = field;
      for (let n = 2; names.has(field); n++) field = `${base}${n}`;
      names.add(field);
      declared.fields.push({ key, name: field, type: typeOf(prop.shape, spec.type(key), declared), optional: prop.seen < object.seen });
    }
    return name;
  };

  const plainObject = shape.object && !(shape.null || shape.boolean || shape.integer || shape.fraction || shape.string || shape.items);
  if (plainObject) {
    declare(shape.object!, rootName, undefined, true);
    return { objects, root: { base: { k: 'object', name: rootName }, nullable: false }, renamed };
  }
  const root = typeOf(shape, rootName, undefined);
  return { objects, root, renamed };
}

/** Children before parents, for languages that need a name defined before it is used. */
function postOrder(model: Model): ObjectType[] {
  const byName = new Map(model.objects.map((object) => [object.name, object]));
  const out: ObjectType[] = [];
  const seen = new Set<string>();
  const visit = (object: ObjectType) => {
    if (seen.has(object.name)) return;
    seen.add(object.name);
    for (const child of object.children) visit(byName.get(child)!);
    out.push(object);
  };
  for (const object of model.objects) visit(object);
  return out;
}

const isAny = (type: TypeRef) => type.base.k === 'any';
const hasObject = (type: TypeRef): boolean => type.base.k === 'object' || (type.base.k === 'array' && hasObject(type.base.item));
const quote = (text: string) => JSON.stringify(text);
const usesType = (model: Model, test: (type: TypeRef) => boolean): boolean => {
  const walk = (type: TypeRef): boolean => test(type) || (type.base.k === 'array' && walk(type.base.item)) || (type.base.k === 'any' && type.base.options.some(walk));
  return walk(model.root) || model.objects.some((object) => object.fields.some((field) => walk(field.type)));
};
const mapTypes = (model: Model, change: (base: Base) => Base): Model => {
  const fix = (type: TypeRef): TypeRef => {
    const b = type.base;
    const base = b.k === 'array' ? { k: 'array' as const, item: fix(b.item) } : b.k === 'any' ? { k: 'any' as const, options: b.options.map(fix) } : change(b);
    return { ...type, base };
  };
  return { ...model, objects: model.objects.map((object) => ({ ...object, fields: object.fields.map((field) => ({ ...field, type: fix(field.type) })) })), root: fix(model.root) };
};
const isBig = (type: TypeRef) => type.base.k === 'bigint';
/** The JSON keys whose values include integers that need the big-integer type ("the root" for a root value). */
function bigKeys(model: Model): string[] {
  const has = (type: TypeRef): boolean => isBig(type) || (type.base.k === 'array' && has(type.base.item)) || (type.base.k === 'any' && type.base.options.some(has));
  const keys = model.objects.flatMap((object) => object.fields.filter((field) => has(field.type)).map((field) => quote(field.key)));
  if (has(model.root)) keys.push('the root');
  return [...new Set(keys)];
}
/** The root is a plain object, so no alias for it is needed. */
const rootIsObject = (model: Model, rootName: string) => model.root.base.k === 'object' && model.root.base.name === rootName && !model.root.nullable;

// ------------------------------------------------------------- Go

function toGo(model: Model, rootName: string): string {
  const goType = (type: TypeRef): string => {
    const b = type.base;
    if (b.k === 'any') return 'any';
    if (b.k === 'array') return `[]${goType(b.item)}`;
    // *big.Int reads and writes bare JSON numbers of any size, and nil stands for null.
    if (b.k === 'bigint') return '*big.Int';
    const name = b.k === 'string' ? 'string' : b.k === 'int' ? 'int' : b.k === 'float' ? 'float64' : b.k === 'bool' ? 'bool' : b.name;
    return type.nullable ? `*${name}` : name;
  };
  const width = (text: string) => [...text].length;
  const pad = (text: string, size: number) => text + ' '.repeat(size - width(text));
  const untaggable: string[] = [];
  const blocks = model.objects.map((object) => {
    if (object.fields.length === 0) return `type ${object.name} struct{}`;
    const rows = object.fields.map((field) => {
      let type = goType(field.type);
      // omitempty never leaves out a struct, and leaves out a present 0, "" or false: a pointer keeps "missing" apart.
      if (field.optional && !type.startsWith('*') && !type.startsWith('[]') && type !== 'any') type = `*${type}`;
      if (!GO_TAG.test(field.key)) untaggable.push(quote(field.key));
      return [field.name, type, `\`json:${quote(field.key + (field.optional ? ',omitempty' : ''))}\``] as const;
    });
    const nameWidth = maxOf(rows.map(([name]) => width(name)));
    const typeWidth = maxOf(rows.map(([, type]) => width(type)));
    return `type ${object.name} struct {\n${rows.map(([name, type, tag]) => `\t${pad(name, nameWidth)} ${pad(type, typeWidth)} ${tag}`).join('\n')}\n}`;
  });
  if (!rootIsObject(model, rootName)) blocks.unshift(`type ${rootName} ${goType(model.root)}`);
  if (usesType(model, isBig)) blocks.unshift('import "math/big"');
  // Rename the package to match the folder the file goes in; main suits a quick program.
  blocks.unshift('package main');
  if (untaggable.length) blocks.splice(1, 0, `// Note: encoding/json cannot match the key${untaggable.length > 1 ? 's' : ''} ${[...new Set(untaggable)].join(', ')} by tag, so ${untaggable.length > 1 ? 'those fields fall' : 'that field falls'} back to the Go field name.`);
  return blocks.join('\n\n');
}

// ------------------------------------------------------------- Rust

/** i128 or u128 when every value seen fits, as serde_json reads both exactly; otherwise its Number. */
function rustBig({ min, max }: { min: bigint; max: bigint }): string {
  if (min >= -(2n ** 127n) && max < 2n ** 127n) return 'i128';
  if (min >= 0n && max < 2n ** 128n) return 'u128';
  return 'serde_json::Number';
}

function toRust(model: Model, rootName: string): string {
  const rustType = (type: TypeRef): string => {
    const b = type.base;
    if (b.k === 'any') return 'serde_json::Value';
    if (b.k === 'bigint') {
      const name = rustBig(b);
      return type.nullable ? `Option<${name}>` : name;
    }
    const name = b.k === 'string' ? 'String' : b.k === 'int' ? 'i64' : b.k === 'float' ? 'f64' : b.k === 'bool' ? 'bool' : b.k === 'object' ? b.name : `Vec<${rustType(b.item)}>`;
    return type.nullable ? `Option<${name}>` : name;
  };
  const blocks = model.objects.map((object) => {
    const lines = object.fields.flatMap((field) => {
      const attrs: string[] = [];
      if (field.name !== field.key) attrs.push(`rename = ${quote(field.key)}`);
      let type = rustType(field.type);
      if (field.optional) {
        if (!type.startsWith('Option<')) type = `Option<${type}>`;
        attrs.push('default', 'skip_serializing_if = "Option::is_none"');
      }
      return [...(attrs.length ? [`    #[serde(${attrs.join(', ')})]`] : []), `    pub ${field.name}: ${type},`];
    });
    return `#[derive(Debug, Clone, Serialize, Deserialize)]\npub struct ${object.name} {${lines.length ? `\n${lines.join('\n')}\n` : ''}}`;
  });
  if (!rootIsObject(model, rootName)) blocks.unshift(`pub type ${rootName} = ${rustType(model.root)};`);
  const huge = usesType(model, (type) => type.base.k === 'bigint' && rustBig(type.base) === 'serde_json::Number');
  const note = huge ? ['// serde_json::Number keeps integers beyond 128 bits exactly only with serde_json\'s "arbitrary_precision" feature.'] : [];
  // With no struct to derive for, the import would only draw an unused-import warning.
  return [...note, ...(model.objects.length ? ['use serde::{Deserialize, Serialize};'] : []), ...blocks].join('\n\n');
}

// ------------------------------------------------------------- Python

function toPython(model: Model, rootName: string, pydantic: boolean): string {
  let any = false;
  let optional = false;
  const pyType = (type: TypeRef): string => {
    const b = type.base;
    if (b.k === 'any') { any = true; return 'Any'; }
    const name = b.k === 'string' ? 'str' : b.k === 'int' || b.k === 'bigint' ? 'int' : b.k === 'float' ? 'float' : b.k === 'bool' ? 'bool' : b.k === 'object' ? b.name : `list[${pyType(b.item)}]`;
    if (!type.nullable) return name;
    optional = true;
    return `Optional[${name}]`;
  };
  // A dataclass converts to and from the JSON keys itself; the helpers build each value by type.
  const convert = (type: TypeRef, value: string, depth: number, method: (value: string, name: string) => string): string => {
    const b = type.base;
    let inner: string;
    if (b.k === 'object') inner = method(value, b.name);
    else if (b.k === 'array' && hasObject(b.item)) {
      const v = depth ? `v${depth}` : 'v';
      inner = `[${convert(b.item, v, depth + 1, method)} for ${v} in ${value}]`;
    } else return value;
    return type.nullable ? `None if ${value} is None else ${inner}` : inner;
  };
  const fromDict = (value: string, name: string) => `${name}.from_dict(${value})`;
  const toDict = (value: string) => `${value}.to_dict()`;
  let aliases = false;
  let config = false;
  const types = new Set(model.objects.map((object) => object.name));
  const blocks = postOrder(model).map((object) => {
    // A field named after one of the classes would rebind that name for the annotations after it.
    const taken = new Set(object.fields.map((field) => field.name));
    const renamedFields = object.fields.map((field) => {
      if (!types.has(field.name)) return field;
      let name = `${field.name}_`;
      for (let n = 2; taken.has(name); n++) name = `${field.name}_${n}`;
      taken.add(name);
      return { ...field, name };
    });
    const fields = pydantic ? renamedFields : [...renamedFields.filter((field) => !field.optional), ...renamedFields.filter((field) => field.optional)];
    const settings: string[] = [];
    // Without it a model with aliases can be built only by alias, not by its field names.
    if (pydantic && fields.some((field) => field.name !== field.key)) settings.push('populate_by_name=True');
    // Pydantic before 2.10 warns about any field starting with model_ unless told otherwise.
    if (pydantic && fields.some((field) => field.name.startsWith('model_'))) settings.push('protected_namespaces=()');
    if (settings.length) config = true;
    const lines = fields.map((field) => {
      let type = pyType(field.type);
      if (field.optional && type !== 'Any' && !type.startsWith('Optional[')) { optional = true; type = `Optional[${type}]`; }
      const renamed = field.name !== field.key;
      if (pydantic && renamed) {
        aliases = true;
        return `    ${field.name}: ${type} = Field(${field.optional ? 'default=None, ' : ''}alias=${quote(field.key)})`;
      }
      return `    ${field.name}: ${type}${field.optional ? ' = None' : ''}${renamed ? `  # JSON key ${quote(field.key)}` : ''}`;
    });
    if (settings.length) lines.unshift(`    model_config = ConfigDict(${settings.join(', ')})`, '');
    if (pydantic) return `class ${object.name}(BaseModel):\n${lines.length ? lines.join('\n') : '    pass'}`;
    const reads = fields.map((field) => {
      const source = field.optional ? `data.get(${quote(field.key)})` : `data[${quote(field.key)}]`;
      return `            ${field.name}=${convert(field.optional ? { ...field.type, nullable: true } : field.type, source, 0, fromDict)},`;
    });
    const required = fields.filter((field) => !field.optional).map((field) => `            ${quote(field.key)}: ${convert(field.type, `self.${field.name}`, 0, toDict)},`);
    const optionalWrites = fields.filter((field) => field.optional).map((field) =>
      `        if self.${field.name} is not None:\n            data[${quote(field.key)}] = ${convert({ ...field.type, nullable: false }, `self.${field.name}`, 0, toDict)}\n`);
    const methods = [
      `    @classmethod\n    def from_dict(cls, data: dict[str, Any]) -> ${object.name}:\n        return cls(${reads.length ? `\n${reads.join('\n')}\n        ` : ''})`,
      optionalWrites.length
        ? `    def to_dict(self) -> dict[str, Any]:\n        data: dict[str, Any] = {${required.length ? `\n${required.join('\n')}\n        ` : ''}}\n${optionalWrites.join('')}        return data`
        : `    def to_dict(self) -> dict[str, Any]:\n        return {${required.length ? `\n${required.join('\n')}\n        ` : ''}}`,
    ];
    return `@dataclass\nclass ${object.name}:\n${lines.length ? `${lines.join('\n')}\n\n` : ''}${methods.join('\n\n')}`;
  });
  if (!rootIsObject(model, rootName)) {
    blocks.push(`${rootName} = ${pyType(model.root)}`);
    if (!pydantic && hasObject(model.root)) {
      const name = snake(rootName);
      blocks.push(`def ${name}_from_dict(data: Any) -> ${rootName}:\n    return ${convert(model.root, 'data', 0, fromDict)}`);
      blocks.push(`def ${name}_to_dict(value: ${rootName}) -> Any:\n    return ${convert(model.root, 'value', 0, toDict)}`);
    }
  }
  if (!pydantic && (model.objects.length || hasObject(model.root))) any = true;
  const typing = [any && 'Any', optional && 'Optional'].filter(Boolean);
  const head = [
    ...(pydantic ? ['# Dump with model_dump(by_alias=True, exclude_unset=True) to reproduce the original JSON.'] : []),
    'from __future__ import annotations',
  ].join('\n');
  const imports = [head];
  const stdlib = [...(pydantic ? [] : ['from dataclasses import dataclass']), ...(typing.length ? [`from typing import ${typing.join(', ')}`] : [])];
  if (stdlib.length) imports.push(stdlib.join('\n'));
  if (pydantic) imports.push(`from pydantic import ${['BaseModel', config && 'ConfigDict', aliases && 'Field'].filter(Boolean).join(', ')}`);
  return `${imports.join('\n\n')}\n\n\n${blocks.join('\n\n\n')}`;
}

// ------------------------------------------------------------- Java

function toJava(model: Model, rootName: string): string {
  let list = false;
  let bigInteger = false;
  const javaType = (type: TypeRef, boxed: boolean): string => {
    const b = type.base;
    const box = boxed || type.nullable;
    if (b.k === 'any') return 'Object';
    if (b.k === 'string') return 'String';
    if (b.k === 'int') return box ? 'Long' : 'long';
    if (b.k === 'bigint') { bigInteger = true; return 'BigInteger'; }
    if (b.k === 'float') return box ? 'Double' : 'double';
    if (b.k === 'bool') return box ? 'Boolean' : 'boolean';
    if (b.k === 'object') return b.name;
    list = true;
    return `List<${javaType(b.item, true)}>`;
  };
  let annotated = false;
  const blocks = model.objects.map((object) => {
    const modifier = object.name === rootName ? 'public ' : '';
    if (object.fields.length === 0) return `${modifier}record ${object.name}() {}`;
    const params = object.fields.map((field) => {
      const renamed = field.name !== field.key;
      if (renamed) annotated = true;
      return `    ${renamed ? `@JsonProperty(${quote(field.key)}) ` : ''}${javaType(field.type, field.optional)} ${field.name}`;
    });
    return `${modifier}record ${object.name}(\n${params.join(',\n')}\n) {}`;
  });
  if (!rootIsObject(model, rootName)) blocks.unshift(`// ${rootName}: ${javaType(model.root, true)}`);
  const imports = [annotated && 'import com.fasterxml.jackson.annotation.JsonProperty;', bigInteger && 'import java.math.BigInteger;', list && 'import java.util.List;'].filter(Boolean);
  return [...(imports.length ? [imports.join('\n')] : []), ...blocks].join('\n\n');
}

// ------------------------------------------------------------- Kotlin

const KOTLIN_BIG_INTEGER = `/** Reads and writes integers beyond 64 bits as bare JSON numbers. */
object BigIntegerSerializer : kotlinx.serialization.KSerializer<BigInteger> {
    override val descriptor = kotlinx.serialization.descriptors.PrimitiveSerialDescriptor("java.math.BigInteger", kotlinx.serialization.descriptors.PrimitiveKind.STRING)

    override fun deserialize(decoder: kotlinx.serialization.encoding.Decoder): BigInteger =
        BigInteger((decoder as kotlinx.serialization.json.JsonDecoder).decodeJsonElement().jsonPrimitive.content)

    @OptIn(kotlinx.serialization.ExperimentalSerializationApi::class)
    override fun serialize(encoder: kotlinx.serialization.encoding.Encoder, value: BigInteger) =
        (encoder as kotlinx.serialization.json.JsonEncoder).encodeJsonElement(kotlinx.serialization.json.JsonUnquotedLiteral(value.toString()))
}`;

function toKotlin(model: Model, rootName: string, keepNulls: boolean): string {
  let element = false;
  let renamed = false;
  let big = false;
  let encodeDefault = false;
  const ktType = (type: TypeRef): string => {
    const b = type.base;
    if (b.k === 'any') element = true;
    if (b.k === 'bigint') big = true;
    const name = b.k === 'any' ? 'JsonElement' : b.k === 'string' ? 'String' : b.k === 'int' ? 'Long' : b.k === 'bigint' ? 'BigInteger' : b.k === 'float' ? 'Double' : b.k === 'bool' ? 'Boolean' : b.k === 'object' ? b.name : `List<${ktType(b.item)}>`;
    return type.nullable ? `${name}?` : name;
  };
  const blocks = model.objects.map((object) => {
    if (object.fields.length === 0) return `@Serializable\nclass ${object.name}`;
    const params = object.fields.flatMap((field) => {
      let type = ktType(field.type);
      if (field.optional && !type.endsWith('?')) type += '?';
      const lines: string[] = [];
      // A Kotlin string template starts at "$", so the key's own dollar signs are escaped.
      if (field.name !== field.key) { renamed = true; lines.push(`    @SerialName(${quote(field.key).replaceAll('$', '\\$')})`); }
      // Without it the null default is left out on the way back, the same as a missing key.
      if (field.optional && keepNulls) { encodeDefault = true; lines.push('    @EncodeDefault'); }
      lines.push(`    val ${field.name}: ${type}${field.optional ? ' = null' : ''},`);
      return lines;
    });
    return `@Serializable\ndata class ${object.name}(\n${params.join('\n')}\n)`;
  });
  if (!rootIsObject(model, rootName)) blocks.unshift(`typealias ${rootName} = ${ktType(model.root)}`);
  // A typealias cannot carry a custom serializer, so a root holding big integers gets one spelled out.
  let nullableImport = false;
  let serializerImport = false;
  if (big && !rootIsObject(model, rootName) && usesType({ objects: [], root: model.root }, isBig)) {
    const serializer = (type: TypeRef): string => {
      const b = type.base;
      let plain: string;
      if (b.k === 'bigint') plain = 'BigIntegerSerializer';
      else if (b.k === 'array') plain = `kotlinx.serialization.builtins.ListSerializer(${serializer(b.item)})`;
      else if (b.k === 'object') plain = `${b.name}.serializer()`;
      else if (b.k === 'any') plain = 'JsonElement.serializer()';
      else {
        serializerImport = true;
        plain = `${b.k === 'string' ? 'String' : b.k === 'int' ? 'Long' : b.k === 'float' ? 'Double' : 'Boolean'}.serializer()`;
      }
      if (type.nullable) nullableImport = true;
      return type.nullable ? `${plain}.nullable` : plain;
    };
    blocks.splice(1, 0, `/** Decode with Json.decodeFromString(${rootName}Serializer, text): a typealias cannot carry BigIntegerSerializer. */\nval ${rootName}Serializer: kotlinx.serialization.KSerializer<${rootName}> = ${serializer(model.root)}`);
  }
  if (big) blocks.push(KOTLIN_BIG_INTEGER);
  const file = [encodeDefault && '@file:OptIn(ExperimentalSerializationApi::class)', big && '@file:UseSerializers(BigIntegerSerializer::class)'].filter(Boolean);
  const imports = [
    big && 'import java.math.BigInteger',
    encodeDefault && 'import kotlinx.serialization.EncodeDefault',
    encodeDefault && 'import kotlinx.serialization.ExperimentalSerializationApi',
    renamed && 'import kotlinx.serialization.SerialName',
    'import kotlinx.serialization.Serializable',
    big && 'import kotlinx.serialization.UseSerializers',
    nullableImport && 'import kotlinx.serialization.builtins.nullable',
    serializerImport && 'import kotlinx.serialization.builtins.serializer',
    element && 'import kotlinx.serialization.json.JsonElement',
    big && 'import kotlinx.serialization.json.jsonPrimitive',
  ].filter(Boolean);
  return [...(file.length ? [file.join('\n')] : []), imports.join('\n'), ...blocks].join('\n\n');
}

// ------------------------------------------------------------- C#

const CSHARP_BIG_INTEGER = `/// <summary>Reads and writes integers beyond 64 bits as bare JSON numbers.</summary>
public sealed class BigIntegerConverter : JsonConverter<BigInteger>
{
    public override BigInteger Read(ref global::System.Text.Json.Utf8JsonReader reader, global::System.Type typeToConvert, global::System.Text.Json.JsonSerializerOptions options)
    {
        using var document = global::System.Text.Json.JsonDocument.ParseValue(ref reader);
        return BigInteger.Parse(document.RootElement.GetRawText(), global::System.Globalization.CultureInfo.InvariantCulture);
    }

    public override void Write(global::System.Text.Json.Utf8JsonWriter writer, BigInteger value, global::System.Text.Json.JsonSerializerOptions options) =>
        writer.WriteRawValue(value.ToString(global::System.Globalization.CultureInfo.InvariantCulture));
}`;

function toCsharp(model: Model, rootName: string, keepNulls: boolean): string {
  let list = false;
  const csType = (type: TypeRef): string => {
    const b = type.base;
    if (b.k === 'array') list = true;
    const name = b.k === 'any' ? 'object' : b.k === 'string' ? 'string' : b.k === 'int' ? 'long' : b.k === 'bigint' ? 'BigInteger' : b.k === 'float' ? 'double' : b.k === 'bool' ? 'bool' : b.k === 'object' ? b.name : `List<${csType(b.item)}>`;
    return type.nullable ? `${name}?` : name;
  };
  const blocks = model.objects.map((object) => {
    const props = object.fields.map((field) => {
      let type = csType(field.type);
      if (field.optional && !type.endsWith('?')) type += '?';
      const attributes = [`[JsonPropertyName(${quote(field.key)})]`];
      // A key missing from some samples is left out again on the way back, as Go's omitempty does.
      if (field.optional && !keepNulls) attributes.push('[JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]');
      if (isBig(field.type)) attributes.push('[JsonConverter(typeof(BigIntegerConverter))]');
      // Under #nullable enable a non-null reference property needs an initialiser; the deserialiser fills it.
      const reference = !type.endsWith('?') && !['long', 'double', 'bool', 'BigInteger'].includes(type);
      return `${attributes.map((attribute) => `    ${attribute}\n`).join('')}    public ${type} ${field.name} { get; set; }${reference ? ' = default!;' : ''}`;
    });
    return `public class ${object.name}\n{\n${props.join('\n\n')}${props.length ? '\n' : ''}}`;
  });
  if (!rootIsObject(model, rootName)) blocks.unshift(`// ${rootName}: ${csType(model.root)}`);
  const big = usesType(model, isBig);
  // The attribute covers a BigInteger property; inside a list (or at the root) only options can reach it.
  const nested = model.objects.some((object) => object.fields.some((field) => !isBig(field.type) && usesType({ objects: [], root: field.type }, isBig))) || usesType({ objects: [], root: model.root }, isBig);
  if (big) blocks.push(`${nested ? '// A BigInteger in a list or at the root also needs new JsonSerializerOptions { Converters = { new BigIntegerConverter() } }.\n' : ''}${CSHARP_BIG_INTEGER}`);
  const properties = model.objects.some((object) => object.fields.length > 0);
  const usings = [list && 'using System.Collections.Generic;', big && 'using System.Numerics;', (properties || big) && 'using System.Text.Json.Serialization;'].filter(Boolean);
  // The ? on reference types means something only in a nullable context, so the file sets one itself.
  return [...(properties ? ['#nullable enable'] : []), ...(usings.length ? [usings.join('\n')] : []), ...blocks].join('\n\n');
}

// ------------------------------------------------------------- Swift

const SWIFT_JSON_VALUE = `enum JSONValue: Codable {
    case string(String)
    case number(Double)
    case bool(Bool)
    case array([JSONValue])
    case object([String: JSONValue])
    case null

    init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if container.decodeNil() {
            self = .null
        } else if let value = try? container.decode(Bool.self) {
            self = .bool(value)
        } else if let value = try? container.decode(Double.self) {
            self = .number(value)
        } else if let value = try? container.decode(String.self) {
            self = .string(value)
        } else if let value = try? container.decode([JSONValue].self) {
            self = .array(value)
        } else {
            self = .object(try container.decode([String: JSONValue].self))
        }
    }

    func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        switch self {
        case .string(let value): try container.encode(value)
        case .number(let value): try container.encode(value)
        case .bool(let value): try container.encode(value)
        case .array(let value): try container.encode(value)
        case .object(let value): try container.encode(value)
        case .null: try container.encodeNil()
        }
    }
}`;

/**
 * Codable cannot carry a number's digits: JSONDecoder reads one only into a fixed-size type (Decimal keeps 38
 * digits and rounds the rest away), and JSONEncoder writes nothing but those. So decode() first quotes, behind a
 * mark made for that call, each integer at the paths the sample had big ones at (a tokenizer that steps over
 * strings, not a pattern), and init(from:) takes the digits back out of the string; encode() has each value
 * written as a marked string and then unquotes those marks, leaving bare numbers.
 */
const swiftBigInt = (paths: string) => `/// An integer of any size, kept as its exact decimal digits (hand \`description\` to a big-number library for arithmetic).
/// Read and write it with JSONBigInt.decode and JSONBigInt.encode: on its own JSONDecoder or JSONEncoder
/// handles only values that fit in Int64, and throws on the rest instead of rounding them.
struct JSONBigInt: Codable, Hashable, Sendable, CustomStringConvertible, ExpressibleByIntegerLiteral {
    /// The digits, with a leading "-" when negative.
    let description: String

    /// Nil unless the text is a JSON integer, such as "-12345678901234567890".
    init?(_ text: String) {
        let digits = text.hasPrefix("-") ? text.utf8.dropFirst() : text.utf8[...]
        guard let first = digits.first, digits.allSatisfy({ $0 >= 0x30 && $0 <= 0x39 }), first != 0x30 || digits.count == 1 else { return nil }
        description = text == "-0" ? "0" : text
    }

    init(_ value: Int64) { description = String(value) }
    init(integerLiteral value: Int64) { self.init(value) }

    /// Where the big integers sit in the JSON: the object keys down to each one, with nil for an array element.
    static let paths: [[String?]] = ${paths}

    private static let markKey = CodingUserInfoKey(rawValue: "JSONBigInt.mark")!

    /// JSONDecoder.decode, with each integer at \`paths\` read exactly.
    static func decode<T: Decodable>(_ type: T.Type, from data: Data, decoder: JSONDecoder = JSONDecoder()) throws -> T {
        let mark = "JSONBigInt:\\(UUID().uuidString):"
        let userInfo = decoder.userInfo
        defer { decoder.userInfo = userInfo }
        decoder.userInfo[markKey] = mark
        return try decoder.decode(type, from: quoteIntegers(in: data, mark: mark))
    }

    /// JSONEncoder.encode, with each JSONBigInt written as a bare number.
    static func encode<T: Encodable>(_ value: T, encoder: JSONEncoder = JSONEncoder()) throws -> Data {
        let mark = "JSONBigInt:\\(UUID().uuidString):"
        let userInfo = encoder.userInfo
        defer { encoder.userInfo = userInfo }
        encoder.userInfo[markKey] = mark
        return unquoteIntegers(in: try encoder.encode(value), mark: mark)
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if let mark = decoder.userInfo[JSONBigInt.markKey] as? String {
            let text = try container.decode(String.self)
            guard text.hasPrefix(mark), let value = JSONBigInt(String(text.dropFirst(mark.count))) else {
                throw DecodingError.dataCorruptedError(in: container, debugDescription: "Expected an integer")
            }
            self = value
        } else if let value = try? container.decode(Int64.self) {
            self.init(value)
        } else {
            throw DecodingError.dataCorruptedError(in: container, debugDescription: "Expected an integer; one beyond 64 bits needs JSONBigInt.decode")
        }
    }

    func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        if let mark = encoder.userInfo[JSONBigInt.markKey] as? String {
            try container.encode(mark + description)
        } else if let value = Int64(description) {
            try container.encode(value)
        } else {
            throw EncodingError.invalidValue(self, EncodingError.Context(codingPath: encoder.codingPath, debugDescription: "An integer beyond 64 bits needs JSONBigInt.encode"))
        }
    }

    /// Copies the JSON, quoting each integer at \`paths\` behind the mark; strings are stepped over whole.
    private static func quoteIntegers(in data: Data, mark: String) -> Data {
        let bytes = [UInt8](data)
        var out = [UInt8]()
        out.reserveCapacity(bytes.count + 64)
        var path: [String?] = []
        var inObject: [Bool] = []
        var keyNext = false
        var i = 0
        while i < bytes.count {
            let byte = bytes[i]
            if byte == 0x22 {
                let start = i
                i += 1
                while i < bytes.count && bytes[i] != 0x22 { i += bytes[i] == 0x5C ? 2 : 1 }
                i = min(i + 1, bytes.count)
                let string = bytes[start..<i]
                if keyNext && !path.isEmpty {
                    path[path.count - 1] = string.contains(0x5C)
                        ? try? JSONDecoder().decode(String.self, from: Data(string))
                        : String(decoding: string.dropFirst().dropLast(), as: UTF8.self)
                    keyNext = false
                }
                out.append(contentsOf: string)
                continue
            }
            if byte == 0x2D || (byte >= 0x30 && byte <= 0x39) {
                let start = i
                while i < bytes.count && (bytes[i] == 0x2B || bytes[i] == 0x2D || bytes[i] == 0x2E || bytes[i] == 0x45 || bytes[i] == 0x65 || (bytes[i] >= 0x30 && bytes[i] <= 0x39)) { i += 1 }
                let number = bytes[start..<i]
                if !number.contains(where: { $0 == 0x2E || $0 == 0x45 || $0 == 0x65 }) && paths.contains(path) {
                    out.append(0x22)
                    out.append(contentsOf: mark.utf8)
                    out.append(contentsOf: number)
                    out.append(0x22)
                } else {
                    out.append(contentsOf: number)
                }
                continue
            }
            switch byte {
            case 0x7B: path.append(nil); inObject.append(true); keyNext = true
            case 0x5B: path.append(nil); inObject.append(false); keyNext = false
            case 0x7D, 0x5D: if !path.isEmpty { path.removeLast(); inObject.removeLast() }; keyNext = false
            case 0x2C: keyNext = inObject.last ?? false
            default: break
            }
            out.append(byte)
            i += 1
        }
        return Data(out)
    }

    /// Copies the JSON, writing each string that starts with the mark as the bare integer after it.
    private static func unquoteIntegers(in data: Data, mark: String) -> Data {
        let bytes = [UInt8](data)
        let quotedMark = [0x22] + Array(mark.utf8)
        var out = [UInt8]()
        out.reserveCapacity(bytes.count)
        var i = 0
        while i < bytes.count {
            guard bytes[i] == 0x22 else { out.append(bytes[i]); i += 1; continue }
            let start = i
            i += 1
            while i < bytes.count && bytes[i] != 0x22 { i += bytes[i] == 0x5C ? 2 : 1 }
            i = min(i + 1, bytes.count)
            let string = bytes[start..<i]
            out.append(contentsOf: string.starts(with: quotedMark) ? string.dropFirst(quotedMark.count).dropLast() : string)
        }
        return Data(out)
    }
}`;

/** A Swift string literal. */
const swiftString = (text: string) => `"${text.replace(/[\\"]/g, '\\$&').replace(/[\u0000-\u001f\u007f]/g, (c) => `\\u{${c.charCodeAt(0).toString(16)}}`)}"`;

/** Where the big integers sit: the object keys down to each one, with null for an array element. */
function bigPaths(model: Model): (string | null)[][] {
  const byName = new Map(model.objects.map((object) => [object.name, object]));
  const out: (string | null)[][] = [];
  const walk = (type: TypeRef, path: (string | null)[]) => {
    const b = type.base;
    if (b.k === 'bigint') out.push(path);
    else if (b.k === 'array') walk(b.item, [...path, null]);
    else if (b.k === 'object') for (const field of byName.get(b.name)!.fields) walk(field.type, [...path, field.key]);
    else if (b.k === 'any') for (const option of b.options) walk(option, path);
  };
  walk(model.root, []);
  return out;
}

function toSwift(model: Model, rootName: string): string {
  let anyUsed = false;
  const swType = (type: TypeRef): string => {
    const b = type.base;
    if (b.k === 'any') anyUsed = true;
    const name = b.k === 'any' ? 'JSONValue' : b.k === 'string' ? 'String' : b.k === 'int' ? 'Int' : b.k === 'bigint' ? 'JSONBigInt' : b.k === 'float' ? 'Double' : b.k === 'bool' ? 'Bool' : b.k === 'object' ? b.name : `[${swType(b.item)}]`;
    return type.nullable ? `${name}?` : name;
  };
  const blocks = model.objects.map((object) => {
    if (object.fields.length === 0) return `struct ${object.name}: Codable {}`;
    const props = object.fields.map((field) => {
      let type = swType(field.type);
      if (field.optional && !type.endsWith('?')) type += '?';
      return `    let ${field.name}: ${type}`;
    });
    let keys = '';
    if (object.fields.some((field) => field.name !== field.key)) {
      keys = `\n\n    enum CodingKeys: String, CodingKey {\n${object.fields.map((field) => `        case ${field.name}${field.name === field.key ? '' : ` = ${quote(field.key)}`}`).join('\n')}\n    }`;
    }
    return `struct ${object.name}: Codable {\n${props.join('\n')}${keys}\n}`;
  });
  if (!rootIsObject(model, rootName)) blocks.unshift(`typealias ${rootName} = ${swType(model.root)}`);
  if (anyUsed) blocks.push(SWIFT_JSON_VALUE);
  if (usesType(model, isBig)) {
    const paths = bigPaths(model).map((path) => `        [${path.map((key) => (key === null ? 'nil' : swiftString(key))).join(', ')}],`);
    blocks.unshift('import Foundation');
    blocks.push(swiftBigInt(`[\n${paths.join('\n')}\n    ]`));
  }
  return blocks.join('\n\n');
}

// ------------------------------------------------------------- Dart

/**
 * jsonDecode reads a big integer as a rounded double, and no reviver sees the source text, so jsonDecodeExact first
 * quotes (behind a mark made for that call) each integer literal an int cannot hold exactly, stepping over strings,
 * and its reviver turns those marked strings into BigInt. jsonEncodeExact writes each BigInt as a marked string and
 * then unquotes the marks, so the numbers come out bare.
 */
const DART_BIG_INT = `/// jsonDecode, except that each integer an int cannot hold exactly comes back as a BigInt.
dynamic jsonDecodeExact(String source) {
  final mark = _bigIntMark();
  return jsonDecode(_quoteBigIntegers(source, mark),
      reviver: (key, value) => value is String && value.startsWith(mark) ? BigInt.parse(value.substring(mark.length)) : value);
}

/// jsonEncode, except that each BigInt is written as a bare JSON number.
String jsonEncodeExact(Object? value, {String? indent}) {
  final mark = _bigIntMark();
  final encoder = JsonEncoder.withIndent(indent, (object) => object is BigInt ? '$mark$object' : (object as dynamic).toJson());
  return encoder.convert(value).replaceAllMapped(RegExp('"$mark(-?[0-9]+)"'), (match) => match[1]!);
}

/// A string no JSON text will hold by chance (128 random bits), made anew for each call.
String _bigIntMark() {
  final random = Random.secure();
  return 'bigint:\${List.generate(8, (_) => random.nextInt(0x10000).toRadixString(16).padLeft(4, '0')).join()}:';
}

/// Copies the JSON, quoting behind the mark each integer literal an int cannot hold exactly; strings are stepped over whole.
String _quoteBigIntegers(String source, String mark) {
  final out = StringBuffer();
  var copied = 0;
  var i = 0;
  while (i < source.length) {
    final c = source.codeUnitAt(i);
    if (c == 0x22) {
      for (i++; i < source.length && source.codeUnitAt(i) != 0x22; i++) {
        if (source.codeUnitAt(i) == 0x5C) {
          i++;
        }
      }
      i++;
    } else if (c == 0x2D || (c >= 0x30 && c <= 0x39)) {
      final start = i;
      while (i < source.length && '+-.eE0123456789'.contains(source[i])) {
        i++;
      }
      final number = source.substring(start, i);
      if (!number.contains(RegExp('[.eE]')) && number != '-0' && int.tryParse(number)?.toString() != number) {
        out
          ..write(source.substring(copied, start))
          ..write('"$mark$number"');
        copied = i;
      }
    } else {
      i++;
    }
  }
  return (out..write(source.substring(copied))).toString();
}`;

const DART_BIG_INT_READ = 'BigInt _bigIntFromJson(Object? value) => value is BigInt ? value : BigInt.from(value as int);';
const DART_DOUBLE_READ = 'double _doubleFromJson(Object? value) => value is BigInt ? value.toDouble() : (value as num).toDouble();';

function toDart(model: Model, rootName: string): string {
  const big = usesType(model, isBig);
  let bigRead = false;
  let doubleRead = false;
  const dartType = (type: TypeRef): string => {
    const b = type.base;
    if (b.k === 'any') return 'dynamic';
    const name = b.k === 'string' ? 'String' : b.k === 'int' ? 'int' : b.k === 'bigint' ? 'BigInt' : b.k === 'float' ? 'double' : b.k === 'bool' ? 'bool' : b.k === 'object' ? b.name : `List<${dartType(b.item)}>`;
    return type.nullable ? `${name}?` : name;
  };
  const literal = (text: string) => `'${text.replace(/[\\'$]/g, '\\$&').replace(/\n/g, '\\n').replace(/\r/g, '\\r')}'`;
  const fromJson = (type: TypeRef, value: string, depth: number): string => {
    const b = type.base;
    let inner: string;
    if (b.k === 'any') return value;
    if (b.k === 'string') inner = `${value} as String`;
    else if (b.k === 'int') inner = `${value} as int`;
    else if (b.k === 'bigint') { bigRead = true; inner = `_bigIntFromJson(${value})`; }
    else if (b.k === 'bool') inner = `${value} as bool`;
    // jsonDecodeExact hands over a big integer in a field of fractions as a BigInt.
    else if (b.k === 'float' && b.big && big) { doubleRead = true; inner = `_doubleFromJson(${value})`; }
    else if (b.k === 'float') inner = `(${value} as num).toDouble()`;
    else if (b.k === 'object') inner = `${b.name}.fromJson(${value} as Map<String, dynamic>)`;
    else {
      const v = depth ? `v${depth}` : 'v';
      const item = fromJson(b.item, v, depth + 1);
      inner = item === v ? `${value} as List<dynamic>` : `(${value} as List<dynamic>).map((${v}) => ${item}).toList()`;
    }
    return type.nullable ? `${value} == null ? null : ${inner}` : inner;
  };
  const toJson = (type: TypeRef, value: string, depth: number): string => {
    const b = type.base;
    const q = type.nullable ? '?' : '';
    if (b.k === 'object') return `${value}${q}.toJson()`;
    if (b.k === 'array' && hasObject(b.item)) {
      const v = depth ? `v${depth}` : 'v';
      return `${value}${q}.map((${v}) => ${toJson(b.item, v, depth + 1)}).toList()`;
    }
    return value;
  };
  const blocks = model.objects.map((object) => {
    const name = object.name;
    if (object.fields.length === 0) {
      return `class ${name} {\n  const ${name}();\n\n  factory ${name}.fromJson(Map<String, dynamic> json) => const ${name}();\n\n  Map<String, dynamic> toJson() => <String, dynamic>{};\n}`;
    }
    const typed = object.fields.map((field) => {
      let type = dartType(field.type);
      if (field.optional && type !== 'dynamic' && !type.endsWith('?')) type += '?';
      return { field, type, nullable: type === 'dynamic' || type.endsWith('?') };
    });
    const declarations = typed.map(({ field, type }) => `  final ${type} ${field.name};`).join('\n');
    const constructor = `  const ${name}({\n${typed.map(({ field, nullable }) => `    ${nullable ? '' : 'required '}this.${field.name},`).join('\n')}\n  });`;
    const reads = typed.map(({ field, nullable }) => {
      const type = nullable && !isAny(field.type) ? { ...field.type, nullable: true } : field.type;
      return `        ${field.name}: ${fromJson(type, `json[${literal(field.key)}]`, 0)},`;
    });
    const factory = `  factory ${name}.fromJson(Map<String, dynamic> json) => ${name}(\n${reads.join('\n')}\n      );`;
    const writes = typed.map(({ field, nullable }) => `        ${literal(field.key)}: ${toJson(nullable && !isAny(field.type) ? { ...field.type, nullable: true } : field.type, field.name, 0)},`);
    const method = `  Map<String, dynamic> toJson() => {\n${writes.join('\n')}\n      };`;
    return `class ${name} {\n${declarations}\n\n${constructor}\n\n${factory}\n\n${method}\n}`;
  });
  if (!rootIsObject(model, rootName)) blocks.unshift(`typedef ${rootName} = ${dartType(model.root)};`);
  if (big) {
    blocks.unshift("import 'dart:convert';\nimport 'dart:math';");
    blocks.push(DART_BIG_INT, ...(bigRead ? [DART_BIG_INT_READ] : []), ...(doubleRead ? [DART_DOUBLE_READ] : []));
  }
  return blocks.join('\n\n');
}

// ------------------------------------------------------------- Zod

/**
 * JSON.parse rounds a big integer to a double before any reviver runs, but the reviver's third argument carries the
 * number's source text (JSON.parse source text access), from which parseJson makes an exact bigint. stringifyJson
 * writes a bigint with JSON.rawJSON, or where that is missing as a marked string whose quotes it then removes.
 */
const ZOD_BIG_INT = `/** JSON.parse, except that each integer beyond Number.MAX_SAFE_INTEGER comes back as an exact bigint. */
export function parseJson(text: string): unknown {
  return JSON.parse(text, (_key, value: unknown, context?: { source?: string }) => {
    if (typeof value !== 'number' || !Number.isInteger(value) || Number.isSafeInteger(value)) return value;
    if (context?.source === undefined) throw new Error('parseJson needs a JSON.parse that passes the source text to the reviver (Node 21+, current browsers)');
    return /^-?\\d+$/.test(context.source) ? BigInt(context.source) : value;
  });
}

/** JSON.stringify, except that each bigint is written as a bare JSON number. */
export function stringifyJson(value: unknown, space?: string | number): string {
  const rawJSON = (JSON as unknown as { rawJSON?: (text: string) => unknown }).rawJSON;
  if (rawJSON) return JSON.stringify(value, (_key, item: unknown) => (typeof item === 'bigint' ? rawJSON(item.toString()) : item), space);
  // Without JSON.rawJSON: write each bigint as a string behind a mark made for this call, then unquote the marks.
  const mark = \`bigint:\${Math.random().toString(36).slice(2)}\${Date.now().toString(36)}:\`;
  const text = JSON.stringify(value, (_key, item: unknown) => (typeof item === 'bigint' ? mark + item.toString() : item), space);
  return text.replace(new RegExp(\`"\${mark}(-?\\\\d+)"\`, 'g'), '$1');
}

/** An integer of any size as a bigint: parseJson gives a bigint for each one beyond 2^53, and a number for the rest. */
export const JsonBigInt = z.union([z.bigint(), z.number().int().transform((value) => BigInt(value))]);`;

function toZod(model: Model, rootName: string): string {
  const big = usesType(model, isBig);
  const schema = (type: TypeRef): string => {
    const b = type.base;
    let text: string;
    if (b.k === 'any') {
      if (b.options.length) text = `z.union([${b.options.map(schema).join(', ')}])`;
      else return type.nullable ? 'z.null()' : 'z.unknown()';
    } else if (b.k === 'string') text = 'z.string()';
    else if (b.k === 'int') text = 'z.number().int()';
    else if (b.k === 'bigint') text = 'JsonBigInt';
    // parseJson hands over a big integer among the fractions as a bigint; as a number it is rounded, as JSON.parse would.
    else if (b.k === 'float' && b.big && big) text = 'z.union([z.number(), z.bigint().transform(Number)])';
    else if (b.k === 'float') text = 'z.number()';
    else if (b.k === 'bool') text = 'z.boolean()';
    else if (b.k === 'object') text = b.name;
    else text = `z.array(${schema(b.item)})`;
    return type.nullable ? `${text}.nullable()` : text;
  };
  const key = (text: string) => (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(text) ? text : quote(text));
  const blocks = postOrder(model).map((object) => {
    const body = object.fields.map((field) => `  ${key(field.key)}: ${schema(field.type)}${field.optional ? '.optional()' : ''},`);
    return `export const ${object.name} = z.object({${body.length ? `\n${body.join('\n')}\n` : ''}});\nexport type ${object.name} = z.infer<typeof ${object.name}>;`;
  });
  if (!rootIsObject(model, rootName)) blocks.push(`export const ${rootName} = ${schema(model.root)};\nexport type ${rootName} = z.infer<typeof ${rootName}>;`);
  return [`import { z } from 'zod';`, ...(big ? [ZOD_BIG_INT] : []), ...blocks].join('\n\n');
}

// ------------------------------------------------------------- PHP

/**
 * json_decode keeps a big integer's digits as a string when given JSON_BIGINT_AS_STRING, so those fields are
 * numeric strings. json_encode would quote them again, so in a file that has them each class also gets
 * jsonSerialize(), which wraps each one in a JsonBigInt; that serialises as a string behind a mark made for the
 * call, and JsonBigInt::encode() then unquotes the marks.
 */
const phpBigInt = (toFloat: boolean) => `/**
 * Integers beyond 64 bits, kept exact as numeric strings of their digits (ready for bcmath or GMP).
 * Read the JSON with JsonBigInt::decode(), which is json_decode() with JSON_BIGINT_AS_STRING, and write it with
 * JsonBigInt::encode() or toJson(), which put these integers back as bare numbers.
 */
final class JsonBigInt implements \\JsonSerializable
{
    private static ?string $mark = null;

    /** @param numeric-string $digits */
    public function __construct(public readonly string $digits)
    {
        if (preg_match('/^-?(?:0|[1-9][0-9]*)$/', $digits) !== 1) {
            throw new \\UnexpectedValueException("Not an integer: $digits");
        }
    }

    public static function decode(string $json): mixed
    {
        return json_decode($json, true, 512, JSON_BIGINT_AS_STRING | JSON_THROW_ON_ERROR);
    }

    /** json_encode(), except that each JsonBigInt is written as a bare number. */
    public static function encode(mixed $value, int $flags = 0): string
    {
        $mark = self::$mark = 'JsonBigInt:' . bin2hex(random_bytes(16)) . ':';
        try {
            $json = json_encode($value, $flags | JSON_THROW_ON_ERROR);
        } finally {
            self::$mark = null;
        }
        return preg_replace('/"' . $mark . '(-?[0-9]+)"/', '$1', $json);
    }

    /** A decoded integer as its exact digits: an int, or the string JSON_BIGINT_AS_STRING made of a larger one. */
    public static function read(mixed $value): ?string
    {
        if ($value === null) {
            return null;
        }
        if (is_int($value)) {
            return (string) $value;
        }
        if (is_string($value) && preg_match('/^-?(?:0|[1-9][0-9]*)$/', $value) === 1) {
            return $value;
        }
        throw new \\UnexpectedValueException('Expected an integer; decode with JsonBigInt::decode() so integers beyond 64 bits stay exact');
    }
${toFloat ? `
    /** A number for a float property; JSON_BIGINT_AS_STRING leaves a big integer among them as a string. */
    public static function toFloat(mixed $value): ?float
    {
        return is_string($value) ? (float) $value : $value;
    }
` : ''}
    /** The digits wrapped for encode(), which writes them as a bare number; null stays null. */
    public static function write(?string $digits): ?self
    {
        return $digits === null ? null : new self($digits);
    }

    public function jsonSerialize(): string
    {
        if (self::$mark === null) {
            throw new \\LogicException('Write with JsonBigInt::encode() or toJson() so integers beyond 64 bits come out as bare numbers');
        }
        return self::$mark . $this->digits;
    }
}`;

function toPhp(model: Model, rootName: string): string {
  const big = usesType(model, isBig);
  let toFloat = false;
  const floatBig = (type: TypeRef) => type.base.k === 'float' && !!type.base.big && big;
  /** Values fromArray() has to convert. */
  const converts = (type: TypeRef): boolean => type.base.k === 'object' || isBig(type) || floatBig(type) || (type.base.k === 'array' && converts(type.base.item));
  const phpType = (type: TypeRef): string => {
    const b = type.base;
    if (b.k === 'any') return 'mixed';
    const name = b.k === 'string' || b.k === 'bigint' ? 'string' : b.k === 'int' ? 'int' : b.k === 'float' ? 'float' : b.k === 'bool' ? 'bool' : b.k === 'object' ? b.name : 'array';
    return type.nullable ? `?${name}` : name;
  };
  const docType = (type: TypeRef): string => {
    const b = type.base;
    const name = b.k === 'any' ? 'mixed' : b.k === 'array' ? `list<${docType(b.item)}>` : b.k === 'bigint' ? 'numeric-string' : phpType({ base: b, nullable: false });
    return type.nullable && b.k !== 'any' ? `${name}|null` : name;
  };
  const read = (type: TypeRef, value: string, depth: number): string => {
    const b = type.base;
    // Both pass null through.
    if (isBig(type)) return `JsonBigInt::read(${value})`;
    if (floatBig(type)) { toFloat = true; return `JsonBigInt::toFloat(${value})`; }
    let inner: string;
    if (b.k === 'object') inner = `${b.name}::fromArray(${value})`;
    else if (b.k === 'array' && converts(b.item)) {
      if (isBig(b.item)) inner = `array_map(JsonBigInt::read(...), ${value})`;
      else if (floatBig(b.item)) { toFloat = true; inner = `array_map(JsonBigInt::toFloat(...), ${value})`; }
      else {
        const v = `$v${depth || ''}`;
        const q = b.item.nullable ? '?' : '';
        const returns = b.item.base.k === 'object' ? b.item.base.name : 'array';
        inner = `array_map(static fn (${q}array ${v}): ${q}${returns} => ${read(b.item, v, depth + 1)}, ${value})`;
      }
    } else return value;
    return type.nullable ? `${value} === null ? null : ${inner}` : inner;
  };
  /** The value jsonSerialize() writes: big integers wrapped in JsonBigInt, the rest as they are (objects serialise themselves). */
  const write = (type: TypeRef, value: string, depth: number): string => {
    const b = type.base;
    if (isBig(type)) return `JsonBigInt::write(${value})`;
    if (b.k !== 'array' || !usesType({ objects: [], root: b.item }, isBig)) return value;
    let inner: string;
    if (isBig(b.item)) inner = `array_map(JsonBigInt::write(...), ${value})`;
    else {
      const v = `$v${depth || ''}`;
      const q = b.item.nullable ? '?' : '';
      inner = `array_map(static fn (${q}array ${v}): ${q}array => ${write(b.item, v, depth + 1)}, ${value})`;
    }
    return type.nullable ? `${value} === null ? null : ${inner}` : inner;
  };
  const serialize = (object: ObjectType): string => {
    if (!big) return '';
    const lead: string[] = [];
    const rest: string[] = [];
    for (const field of object.fields) {
      const key = phpString(field.key);
      const value = write(field.optional ? { ...field.type, nullable: false } : field.type, `$this->${field.name}`, 0);
      if (field.optional) rest.push(`        if ($this->${field.name} !== null) {\n            $data[${key}] = ${value};\n        }`);
      else if (rest.length) rest.push(`        $data[${key}] = ${value};`);
      else lead.push(`            ${key} => ${value},`);
    }
    const body = object.fields.length === 0
      ? '        return new \\stdClass();'
      : `        $data = [${lead.length ? `\n${lead.join('\n')}\n        ` : ''}];\n${rest.map((line) => `${line}\n`).join('')}        return (object) $data;`;
    return `\n\n    public function jsonSerialize(): \\stdClass\n    {\n${body}\n    }\n\n    public function toJson(int $flags = 0): string\n    {\n        return JsonBigInt::encode($this, $flags);\n    }`;
  };
  const blocks = postOrder(model).map((object) => {
    const head = `final class ${object.name}${big ? ' implements \\JsonSerializable' : ''}\n{\n`;
    const fields = [...object.fields.filter((field) => !field.optional), ...object.fields.filter((field) => field.optional)];
    if (fields.length === 0) {
      return `${head}    public static function fromArray(array $data): self\n    {\n        return new self();\n    }${serialize(object)}\n}`;
    }
    const docs: string[] = [];
    const params = fields.map((field) => {
      let type = phpType(field.type);
      if (field.optional && type !== 'mixed' && !type.startsWith('?')) type = `?${type}`;
      if (field.type.base.k === 'array' || isBig(field.type)) docs.push(`     * @param ${docType(field.optional ? { ...field.type, nullable: true } : field.type)} $${field.name}`);
      return `        public ${type} $${field.name}${field.optional ? ' = null' : ''},`;
    });
    const doc = docs.length ? `    /**\n${docs.join('\n')}\n     */\n` : '';
    const args = fields.map((field) => {
      const source = `$data[${phpString(field.key)}]`;
      if (field.optional) {
        const type = { ...field.type, nullable: true };
        return `            ${field.name}: ${converts(field.type) ? `isset(${source}) ? ${read({ ...type, nullable: false }, source, 0)} : null` : `${source} ?? null`},`;
      }
      return `            ${field.name}: ${read(field.type, source, 0)},`;
    });
    return `${head}${doc}    public function __construct(\n${params.join('\n')}\n    ) {\n    }\n\n    public static function fromArray(array $data): self\n    {\n        return new self(\n${args.join('\n')}\n        );\n    }${serialize(object)}\n}`;
  });
  if (!rootIsObject(model, rootName)) blocks.unshift(`// ${rootName}: ${docType(model.root)}`);
  if (big) blocks.push(phpBigInt(toFloat));
  return ['<?php', 'declare(strict_types=1);', ...blocks].join('\n\n');
}

const phpString = (text: string) => `'${text.replace(/[\\']/g, '\\$&')}'`;

// ------------------------------------------------------------- engine

export const jsonToCode: Engine = {
  id: 'json-to-code',
  params: {
    input: { type: 'text', description: 'A sample JSON document.', required: true },
    language: { type: 'enum', values: CODE_LANGUAGES, description: 'Language to write the types in.', required: true },
    rootName: { type: 'string', description: 'Name of the top-level type; the language\'s reserved words and built-in type names are refused. Nested types are named after their keys, numbered (Error2) where a key\'s name is a built-in type, with a note.', default: 'Root' },
    keepNulls: { type: 'boolean', description: 'Write optional fields back as null instead of leaving them out, so an explicit null survives a round trip (a missing key then comes back as null too). Kotlin and C# only.', default: false },
  },
  run({ input, language, rootName, keepNulls }) {
    const lang = language as Language;
    const spec = SPECS[lang];
    if (!PLAIN.test(rootName)) throw new ToolError('rootName must be a plain identifier of letters, digits and underscores, such as Root or ApiResponse');
    const label = LABELS[lang];
    if (ROOT_KEYWORDS[lang].has(rootName)) throw new ToolError(`rootName "${rootName}" is a reserved word or built-in name in ${label}, so it cannot name a type; pick another, such as Root or ApiResponse`);
    if (spec.reserved.some((name) => name.toLowerCase() === rootName.toLowerCase())) throw new ToolError(`rootName "${rootName}" clashes with a name the ${label} output already uses; pick another`);
    // PHP class names ignore case; elsewhere only the exact name hides the built-in one.
    const same = (name: string) => (lang === 'php' ? name.toLowerCase() === rootName.toLowerCase() : name === rootName);
    if (spec.builtins?.some(same)) throw new ToolError(`rootName "${rootName}" would hide the built-in ${label} type of that name; pick another, such as ${cap(rootName)}Data`);
    // Numbers keep their source text: 1.0 is a float, since an integer type would reject it on the
    // way back in, and 12345678901234567890 needs a big-integer type. Neither is an error here.
    let parsed: unknown;
    try {
      parsed = parseWithLiterals(input);
    } catch (error) {
      if (error instanceof ToolError) throw error;
      throw new ToolError(`Invalid JSON: ${describeJsonError(input) ?? (error as Error).message}`);
    }
    const shape = empty();
    observe(shape, parsed);
    let model = buildModel(shape, rootName, spec);
    const keys = bigKeys(model);
    const limit = spec.doubles ? 'Number.MAX_SAFE_INTEGER' : '64 bits';
    // The helper written out for big integers takes a name, which the rest of the output then cannot use.
    const helper = BIG_HELPERS[lang];
    if (helper && keys.length) {
      if (rootName.toLowerCase() === helper.name.toLowerCase()) throw new ToolError(`rootName "${rootName}" clashes with ${helper.name}, which the ${language} output uses for integers beyond ${limit}; pick another`);
      model = buildModel(shape, rootName, { ...spec, reserved: [...spec.reserved, helper.name] });
    }
    const comment = lang === 'python' || lang === 'pydantic' ? '#' : '//';
    const notes = [helper && keys.length ? `// Integers beyond ${limit} in ${keys.join(', ')} ${helper.note(rootName)}.` : ''];
    if (model.renamed?.length) notes.push(`${comment} Numbered so they do not clash with a built-in or imported name: ${model.renamed.join(', ')}.`);
    const note = notes.filter(Boolean).join('\n');
    // Python's int has no limit, so it needs neither a big-integer type nor a note.
    if (lang === 'python' || lang === 'pydantic') model = mapTypes(model, (base) => (base.k === 'bigint' ? { k: 'int' } : base));
    const printers: Record<Language, () => string> = {
      go: () => toGo(model, rootName),
      rust: () => toRust(model, rootName),
      python: () => toPython(model, rootName, false),
      pydantic: () => toPython(model, rootName, true),
      java: () => toJava(model, rootName),
      kotlin: () => toKotlin(model, rootName, keepNulls),
      csharp: () => toCsharp(model, rootName, keepNulls),
      swift: () => toSwift(model, rootName),
      dart: () => toDart(model, rootName),
      zod: () => toZod(model, rootName),
      php: () => toPhp(model, rootName),
    };
    let text = printers[lang]();
    if (note) {
      if (lang === 'php') text = text.replace('declare(strict_types=1);', `declare(strict_types=1);\n\n${note}`);
      else if (lang === 'go') text = text.replace('package main', `package main\n\n${note}`);
      else if (lang === 'csharp' && text.startsWith('#nullable enable')) text = text.replace('#nullable enable', `#nullable enable\n\n${note}`);
      else text = `${note}\n\n${text}`;
    }
    return { text, data: { language, types: model.objects.map((object) => object.name) } };
  },
};

/**
 * Languages whose standard JSON reader cannot hand over a big integer's digits get a helper, written into the
 * output, that does: its name, and the note's ending saying how the integers are kept and how to read and write them.
 */
const LABELS: Record<Language, string> = { go: 'Go', rust: 'Rust', python: 'Python', pydantic: 'Python', java: 'Java', kotlin: 'Kotlin', csharp: 'C#', swift: 'Swift', dart: 'Dart', zod: 'TypeScript', php: 'PHP' };

const BIG_HELPERS: Partial<Record<Language, { name: string; note: (root: string) => string }>> = {
  swift: { name: 'JSONBigInt', note: (root) => `are kept exact as JSONBigInt: decode with JSONBigInt.decode(${root}.self, from: data) and encode with JSONBigInt.encode(value)` },
  dart: { name: 'jsonDecodeExact', note: () => 'are kept exact as BigInt: decode with jsonDecodeExact(text) and encode with jsonEncodeExact(value)' },
  zod: { name: 'JsonBigInt', note: () => 'are read exactly as bigint: parse with parseJson(text) before validating, and write with stringifyJson(value)' },
  php: { name: 'JsonBigInt', note: () => 'are kept exact as numeric strings: decode with JsonBigInt::decode($json) and encode with JsonBigInt::encode($value)' },
};
