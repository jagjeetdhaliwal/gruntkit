import type { Examples } from './types.ts';

const PEOPLE = 'name,age\nAda,36\nAlan,41\nGrace,85\nLinus,9';
const EMAILS = 'id,email\n1,a@x.org\n2,B@x.org\n3,b@x.org\n4,a@x.org';
const BOOKS = '{"store":{"book":[{"title":"A","price":8},{"title":"B","price":12},{"title":"C","price":9}]}}';
const SIX = '[10,11,12,13,14,15]';
const PETS = '{"id":1,"name":"Ada","tags":["x"],"pets":[{"name":"Rex","age":3},{"name":"Tom"}]}';

export const dataExamples: Examples = {
  // ------------------------------------------------------------------ CSV
  'csv-delimiter-converter': [
    {
      title: 'semicolons to commas',
      args: { input: 'name;city\nAda;"London, UK"\nAlan;Wilmslow', delimiter: ';', outputDelimiter: ',' },
      expect: { text: 'name,city\nAda,"London, UK"\nAlan,Wilmslow', data: { rows: 3, columns: 2 } },
      source: 'Python csv.reader/csv.writer (QUOTE_MINIMAL)',
    },
    {
      title: 'quote every field',
      args: { input: 'a,b\n1,2', outputDelimiter: '|', quoteAll: true },
      expect: { text: '"a"|"b"\n"1"|"2"' },
      source: 'Python csv.writer (QUOTE_ALL)',
    },
    { title: 'a separator longer than one character is an error', args: { input: 'a,b', delimiter: ';;' }, expect: { error: 'exactly one character' } },
  ],
  'tsv-to-csv': [
    {
      args: { input: 'name\tnote\nAda\tsays "hi", twice' },
      expect: { text: 'name,note\nAda,"says ""hi"", twice"' },
      source: 'Python csv.reader(delimiter="\\t") then csv.writer',
    },
  ],
  'csv-to-tsv': [
    {
      title: 'a field holding a tab stays quoted',
      args: { input: 'name,note\nAda,"x\ty"\nAlan,plain' },
      expect: { text: 'name\tnote\nAda\t"x\ty"\nAlan\tplain' },
      source: 'Python csv.reader then csv.writer(delimiter="\\t")',
    },
  ],
  'csv-validator': [
    { args: { input: 'name,age\nAda,36\nAlan,41' }, expect: { text: 'valid: 2 data rows, 2 columns', data: { valid: true, rows: 2, columns: 2 } } },
    {
      title: 'wrong field count and a blank line',
      args: { input: 'name,age\nAda,36,extra\n\nAlan,41\n' },
      expect: { text: 'invalid: 1 error, 1 warning\nerror: Row 2 has 3 fields; the header has 2\nwarning: Row 3 is a blank line', data: { valid: false, errors: 1, warnings: 1 } },
      source: 'counted by hand',
    },
    {
      title: 'an unclosed quote',
      args: { input: 'name,age\nAlan,"41' },
      expect: { data: { valid: false, errors: 1, issues: [{ severity: 'error', line: 2, column: 6 }] }, contains: ['never closed'] },
      source: 'counted by hand: the quote is the 6th character of line 2',
    },
  ],
  'csv-analyzer': [
    {
      args: { input: 'name,age,member\nAda,36,true\nAlan,41,false\nAda,36,true\nGrace,,true' },
      expect: {
        data: {
          rows: 4, columnCount: 3, duplicateRows: 1,
          columns: [
            { name: 'name', type: 'string', missing: 0, distinct: 3, minLength: 3, maxLength: 5 },
            { name: 'age', type: 'integer', missing: 1, missingPercent: 25, distinct: 2, min: 36, max: 41, mean: 37.6666666667 },
            { name: 'member', type: 'boolean', missing: 0, distinct: 2 },
          ],
        },
      },
      source: 'by hand: mean of 36, 41, 36 = 113/3',
    },
  ],
  'csv-cleaner': [
    {
      title: 'trim, drop empty and duplicate rows',
      args: { input: 'name , age\n Ada ,36\n,\nAlan, 41 \nAlan,41', dropDuplicates: true },
      expect: { text: 'name,age\nAda,36\nAlan,41', data: { emptyRowsRemoved: 1, duplicatesRemoved: 1, emptyColumnsRemoved: 0 } },
      source: 'by hand',
    },
    {
      title: 'drop an empty column',
      args: { input: 'a,b,c\n1,,3\n4,,6', dropEmptyColumns: true },
      expect: { text: 'a,c\n1,3\n4,6', data: { emptyColumnsRemoved: 1 } },
      source: 'by hand',
    },
  ],
  'csv-duplicates': [
    {
      title: 'report, comparing one column without case',
      args: { input: EMAILS, columns: 'email', ignoreCase: true },
      expect: { text: '2 duplicate rows in 2 groups (row 1 is the header)\nrows 2, 5: a@x.org\nrows 3, 4: B@x.org', data: { duplicateGroups: 2, duplicateRows: 2 } },
      source: 'by hand',
    },
    {
      title: 'keep the first of each group',
      args: { input: EMAILS, columns: 'email', output: 'unique' },
      expect: { text: 'id,email\n1,a@x.org\n2,B@x.org\n3,b@x.org' },
      source: 'by hand (case-sensitive, so B@x.org and b@x.org differ)',
    },
    { title: 'an unknown column is an error', args: { input: EMAILS, columns: 'phone' }, expect: { error: 'No column named "phone"' } },
  ],
  'csv-split-column': [
    {
      title: 'first word, then the rest',
      args: { input: 'name,age\nAda Lovelace,36\nAlan Mathison Turing,41\nPlato,80', column: 'name', maxParts: 2, names: 'first,last' },
      expect: { text: 'first,last,age\nAda,Lovelace,36\nAlan,Mathison Turing,41\nPlato,,80' },
      source: 'by hand',
    },
    {
      title: 'on a hyphen, keeping the original',
      args: { input: 'date\n2024-01-15', column: 'date', separator: '-', keepOriginal: true },
      expect: { text: 'date,date_1,date_2,date_3\n2024-01-15,2024,01,15' },
      source: 'by hand',
    },
  ],
  'csv-merge-columns': [
    {
      args: { input: 'first,last,age\nAda,Lovelace,36\nAlan,Turing,41', columns: 'first,last', name: 'full' },
      expect: { text: 'full,age\nAda Lovelace,36\nAlan Turing,41' },
      source: 'by hand',
    },
    {
      title: 'skip empty values',
      args: { input: 'street,unit,city\nMain St,,Leeds\nHigh St,4B,York', columns: 'street,unit,city', separator: ', ', skipEmpty: true, name: 'address' },
      expect: { text: 'address\n"Main St, Leeds"\n"High St, 4B, York"' },
      source: 'by hand',
    },
    { title: 'one column is an error', args: { input: 'a,b\n1,2', columns: 'a' }, expect: { error: 'at least two columns' } },
  ],
  'csv-sort-filter': [
    {
      title: 'age over 20, oldest first',
      args: { input: PEOPLE, filterColumn: 'age', filterOp: 'gt', filterValue: '20', sortBy: 'age', order: 'desc' },
      expect: { text: 'name,age\nGrace,85\nAlan,41\nAda,36', data: { rows: 3, rowsBefore: 4, sortedAs: 'number' } },
      source: 'by hand',
    },
    {
      title: 'numbers sort numerically, not as text',
      args: { input: PEOPLE, sortBy: 'age' },
      expect: { text: 'name,age\nLinus,9\nAda,36\nAlan,41\nGrace,85' },
      source: 'by hand',
    },
    {
      title: 'empty cells sort last, even descending',
      args: { input: 'n,v\na,3\nb,\nc,10\nd,-1', sortBy: 'v', order: 'desc' },
      expect: { text: 'n,v\nc,10\na,3\nd,-1\nb,' },
      source: 'by hand',
    },
  ],

  // ------------------------------------------------------------------ JSON
  'json-flatten': [
    {
      args: { input: '{"user":{"name":"Ada","tags":["x","y"]},"odd key":{},"n":null}' },
      expect: { text: '{\n  "user.name": "Ada",\n  "user.tags[0]": "x",\n  "user.tags[1]": "y",\n  "[\\"odd key\\"]": {},\n  "n": null\n}', data: { keys: 5 } },
      source: 'by hand',
    },
  ],
  'json-unflatten': [
    {
      args: { input: '{"user.name":"Ada","user.tags[0]":"x","user.tags[1]":"y","[\\"odd key\\"]":{}}', indent: 0 },
      expect: { text: '{"user":{"name":"Ada","tags":["x","y"]},"odd key":{}}' },
      source: 'by hand (inverse of the json-flatten example)',
    },
    { title: 'a path that is both a value and a container is an error', args: { input: '{"a":1,"a.b":2}' }, expect: { error: 'conflicts' } },
  ],
  'json-escape': [
    {
      args: { input: 'He said "hi"\n\tC:\\temp' },
      expect: { text: 'He said \\"hi\\"\\n\\tC:\\\\temp' },
      source: 'Python json.dumps (without the outer quotes)',
    },
    { title: 'a full string literal', args: { input: 'a"b', quotes: true }, expect: { text: '"a\\"b"' }, source: 'Python json.dumps' },
  ],
  'json-unescape': [
    {
      args: { input: 'He said \\"hi\\"\\n\\u00e9\\t\\\\' },
      expect: { text: 'He said "hi"\né\t\\' },
      source: 'Python json.loads',
    },
    { title: 'surrounding quotes are allowed', args: { input: '"quoted\\u0021"' }, expect: { text: 'quoted!' }, source: 'U+0021 is "!"' },
    { title: 'an escape JSON lacks is an error', args: { input: 'bad \\x escape' }, expect: { error: 'Not a valid JSON string body' } },
  ],
  'json-path': [
    {
      args: { input: BOOKS, path: '$.store.book[*].title' },
      expect: { text: '[\n  "A",\n  "B",\n  "C"\n]', data: { count: 3, paths: ["$['store']['book'][0]['title']", "$['store']['book'][1]['title']", "$['store']['book'][2]['title']"] } },
      source: 'RFC 9535 normalized paths, by hand',
    },
    {
      title: 'recursive descent',
      args: { input: '{"a":{"id":1,"b":{"id":2}},"c":[{"id":3}]}', path: '$..id' },
      expect: { data: { count: 3, paths: ["$['a']['id']", "$['a']['b']['id']", "$['c'][0]['id']"] } },
      source: 'by hand',
    },
    {
      title: 'negative step slice',
      args: { input: SIX, path: '$[::-2]' },
      expect: { data: { paths: ['$[5]', '$[3]', '$[1]'] } },
      source: 'RFC 9535 section 2.3.4.2: start defaults to len-1 for a negative step',
    },
    { title: 'filters are not supported', args: { input: '{"a":1}', path: '$[?(@.a)]' }, expect: { error: 'not supported' } },
  ],
  'json-to-typescript': [
    {
      title: 'optional key from a missing field',
      args: { input: PETS, rootName: 'User' },
      expect: { text: 'export interface User {\n  id: number;\n  name: string;\n  tags: string[];\n  pets: PetsItem[];\n}\n\nexport interface PetsItem {\n  name: string;\n  age?: number;\n}' },
      source: 'by hand',
    },
    { title: 'mixed array', args: { input: '[1,"a",null]' }, expect: { text: 'export type Root = (string | number | null)[];' }, source: 'by hand' },
  ],
  'json-to-go': [
    { args: { input: PETS, rootName: 'User' }, expect: { text: "type User struct {\n\tID   int        `json:\"id\"`\n\tName string     `json:\"name\"`\n\tTags []string   `json:\"tags\"`\n\tPets []PetsItem `json:\"pets\"`\n}\n\ntype PetsItem struct {\n\tName string `json:\"name\"`\n\tAge  *int   `json:\"age,omitempty\"`\n}" }, source: 'by hand; checked with gofmt and go vet' },
    { title: 'a root array, Go initialisms and a nullable field as a pointer', args: { input: '[{"user_id":7,"avatar_url":"a.png"},{"user_id":8,"avatar_url":null}]' }, expect: { text: "type Root []RootItem\n\ntype RootItem struct {\n\tUserID    int     `json:\"user_id\"`\n\tAvatarURL *string `json:\"avatar_url\"`\n}" }, source: 'by hand; checked with gofmt and go vet' },
    { title: 'a root name that is not an identifier', args: { input: '{}', rootName: 'my type' }, expect: { error: 'plain identifier' } },
    { title: 'integers beyond 64 bits become *big.Int, and optional fields are pointers', args: { input: '{"id":12345678901234567890,"rows":[{"n":0,"o":{"a":1}},{}]}' }, expect: { text: "import \"math/big\"\n\ntype Root struct {\n\tID   *big.Int   `json:\"id\"`\n\tRows []RowsItem `json:\"rows\"`\n}\n\ntype RowsItem struct {\n\tN *int `json:\"n,omitempty\"`\n\tO *O   `json:\"o,omitempty\"`\n}\n\ntype O struct {\n\tA int `json:\"a\"`\n}" }, source: 'by hand; built and vetted with Go 1.23, read and written back with encoding/json' },
  ],
  'json-to-rust': [
    { args: { input: PETS, rootName: 'User' }, expect: { text: "use serde::{Deserialize, Serialize};\n\n#[derive(Debug, Clone, Serialize, Deserialize)]\npub struct User {\n    pub id: i64,\n    pub name: String,\n    pub tags: Vec<String>,\n    pub pets: Vec<PetsItem>,\n}\n\n#[derive(Debug, Clone, Serialize, Deserialize)]\npub struct PetsItem {\n    pub name: String,\n    #[serde(default, skip_serializing_if = \"Option::is_none\")]\n    pub age: Option<i64>,\n}" }, source: 'by hand; compiled against serde 1.0' },
    { title: 'keys renamed to snake_case and a keyword', args: { input: '{"userId":1,"type":"cat"}' }, expect: { text: "use serde::{Deserialize, Serialize};\n\n#[derive(Debug, Clone, Serialize, Deserialize)]\npub struct Root {\n    #[serde(rename = \"userId\")]\n    pub user_id: i64,\n    #[serde(rename = \"type\")]\n    pub type_: String,\n}" }, source: 'by hand; compiled against serde 1.0' },
    { title: 'big integers are i128 where they fit and serde_json::Number beyond', args: { input: '{"id":12345678901234567890,"huge":1234567890123456789012345678901234567890123}' }, expect: { text: "// serde_json::Number keeps integers beyond 128 bits exactly only with serde_json's \"arbitrary_precision\" feature.\n\nuse serde::{Deserialize, Serialize};\n\n#[derive(Debug, Clone, Serialize, Deserialize)]\npub struct Root {\n    pub id: i128,\n    pub huge: serde_json::Number,\n}" }, source: 'by hand; built with serde 1.0.208 and serde_json 1.0.125, with and without arbitrary_precision, and read back' },
  ],
  'json-to-python': [
    { args: { input: PETS, rootName: 'User' }, expect: { text: "from __future__ import annotations\n\nfrom dataclasses import dataclass\nfrom typing import Any, Optional\n\n\n@dataclass\nclass PetsItem:\n    name: str\n    age: Optional[int] = None\n\n    @classmethod\n    def from_dict(cls, data: dict[str, Any]) -> PetsItem:\n        return cls(\n            name=data[\"name\"],\n            age=data.get(\"age\"),\n        )\n\n    def to_dict(self) -> dict[str, Any]:\n        data: dict[str, Any] = {\n            \"name\": self.name,\n        }\n        if self.age is not None:\n            data[\"age\"] = self.age\n        return data\n\n\n@dataclass\nclass User:\n    id: int\n    name: str\n    tags: list[str]\n    pets: list[PetsItem]\n\n    @classmethod\n    def from_dict(cls, data: dict[str, Any]) -> User:\n        return cls(\n            id=data[\"id\"],\n            name=data[\"name\"],\n            tags=data[\"tags\"],\n            pets=[PetsItem.from_dict(v) for v in data[\"pets\"]],\n        )\n\n    def to_dict(self) -> dict[str, Any]:\n        return {\n            \"id\": self.id,\n            \"name\": self.name,\n            \"tags\": self.tags,\n            \"pets\": [v.to_dict() for v in self.pets],\n        }" }, source: 'by hand; run with Python 3.12' },
    { title: 'from_dict and to_dict keep the JSON keys, and names the annotations use are renamed', args: { input: '{"float":1.5,"Address":{"k":1},"tags":[{"n":1},{}]}' }, expect: { text: "from __future__ import annotations\n\nfrom dataclasses import dataclass\nfrom typing import Any, Optional\n\n\n@dataclass\nclass Address:\n    k: int\n\n    @classmethod\n    def from_dict(cls, data: dict[str, Any]) -> Address:\n        return cls(\n            k=data[\"k\"],\n        )\n\n    def to_dict(self) -> dict[str, Any]:\n        return {\n            \"k\": self.k,\n        }\n\n\n@dataclass\nclass TagsItem:\n    n: Optional[int] = None\n\n    @classmethod\n    def from_dict(cls, data: dict[str, Any]) -> TagsItem:\n        return cls(\n            n=data.get(\"n\"),\n        )\n\n    def to_dict(self) -> dict[str, Any]:\n        data: dict[str, Any] = {}\n        if self.n is not None:\n            data[\"n\"] = self.n\n        return data\n\n\n@dataclass\nclass Root:\n    float_: float  # JSON key \"float\"\n    Address_: Address  # JSON key \"Address\"\n    tags: list[TagsItem]\n\n    @classmethod\n    def from_dict(cls, data: dict[str, Any]) -> Root:\n        return cls(\n            float_=data[\"float\"],\n            Address_=Address.from_dict(data[\"Address\"]),\n            tags=[TagsItem.from_dict(v) for v in data[\"tags\"]],\n        )\n\n    def to_dict(self) -> dict[str, Any]:\n        return {\n            \"float\": self.float_,\n            \"Address\": self.Address_.to_dict(),\n            \"tags\": [v.to_dict() for v in self.tags],\n        }" }, source: 'by hand; run with Python 3.12, read with from_dict and written back with to_dict' },
  ],
  'json-to-pydantic': [
    { title: 'keys that are not Python names get an alias', args: { input: '{"first name":"Ada","class":"A1","score":null}' }, expect: { text: "# Dump with model_dump(by_alias=True, exclude_unset=True) to reproduce the original JSON.\nfrom __future__ import annotations\n\nfrom typing import Any\n\nfrom pydantic import BaseModel, ConfigDict, Field\n\n\nclass Root(BaseModel):\n    model_config = ConfigDict(populate_by_name=True)\n\n    first_name: str = Field(alias=\"first name\")\n    class_: str = Field(alias=\"class\")\n    score: Any" }, source: 'by hand; validated and dumped back with Pydantic 2.14' },
    { title: 'names BaseModel or the annotations use are renamed, and model_ fields are allowed', args: { input: '{"model_name":"m","items":[{"float":1.5,"json":"j"},{"float":2.0}]}' }, expect: { text: "# Dump with model_dump(by_alias=True, exclude_unset=True) to reproduce the original JSON.\nfrom __future__ import annotations\n\nfrom typing import Optional\n\nfrom pydantic import BaseModel, ConfigDict, Field\n\n\nclass ItemsItem(BaseModel):\n    model_config = ConfigDict(populate_by_name=True)\n\n    float_: float = Field(alias=\"float\")\n    json_: Optional[str] = Field(default=None, alias=\"json\")\n\n\nclass Root(BaseModel):\n    model_config = ConfigDict(protected_namespaces=())\n\n    model_name: str\n    items: list[ItemsItem]" }, source: 'by hand; validated and dumped back with Pydantic 2.14' },
  ],
  'json-to-java': [
    { args: { input: PETS, rootName: 'User' }, expect: { text: "import java.util.List;\n\npublic record User(\n    long id,\n    String name,\n    List<String> tags,\n    List<PetsItem> pets\n) {}\n\nrecord PetsItem(\n    String name,\n    Long age\n) {}" }, source: 'by hand; compiled with javac' },
    { title: 'integers beyond 64 bits become BigInteger', args: { input: '{"id":12345678901234567890,"n":1}' }, expect: { text: "import java.math.BigInteger;\n\npublic record Root(\n    BigInteger id,\n    long n\n) {}" }, source: 'by hand; compiled with javac 17' },
  ],
  'json-to-kotlin': [
    { args: { input: '{"user_id":1,"nick":null,"pets":[{"name":"Rex","age":3},{"name":"Tom"}]}' }, expect: { text: "import kotlinx.serialization.SerialName\nimport kotlinx.serialization.Serializable\nimport kotlinx.serialization.json.JsonElement\n\n@Serializable\ndata class Root(\n    @SerialName(\"user_id\")\n    val userId: Long,\n    val nick: JsonElement?,\n    val pets: List<PetsItem>,\n)\n\n@Serializable\ndata class PetsItem(\n    val name: String,\n    val age: Long? = null,\n)" }, source: 'by hand; compiled with Kotlin 2.4 and kotlinx.serialization 1.13, decoded and encoded back' },
    { title: 'a dollar sign in a key is escaped, and 10.0 is a Double', args: { input: '{"$id":"u1","price":10.0,"in":true}' }, expect: { text: "import kotlinx.serialization.SerialName\nimport kotlinx.serialization.Serializable\n\n@Serializable\ndata class Root(\n    @SerialName(\"\\$id\")\n    val id: String,\n    val price: Double,\n    @SerialName(\"in\")\n    val in_: Boolean,\n)" }, source: 'by hand; compiled with Kotlin 2.4 and kotlinx.serialization 1.13, decoded and encoded back' },
    { title: 'keepNulls writes optional fields back as null', args: { input: '{"rows":[{"a":null,"b":1},{"b":2}]}', keepNulls: true }, expect: { text: "@file:OptIn(ExperimentalSerializationApi::class)\n\nimport kotlinx.serialization.EncodeDefault\nimport kotlinx.serialization.ExperimentalSerializationApi\nimport kotlinx.serialization.Serializable\nimport kotlinx.serialization.json.JsonElement\n\n@Serializable\ndata class Root(\n    val rows: List<RowsItem>,\n)\n\n@Serializable\ndata class RowsItem(\n    @EncodeDefault\n    val a: JsonElement? = null,\n    val b: Long,\n)" }, source: 'by hand; compiled with Kotlin 2.4 and kotlinx.serialization 1.13, decoded and encoded back' },
    { title: 'integers beyond 64 bits become BigInteger with a serializer', args: { input: '{"id":12345678901234567890}' }, expect: { text: "@file:UseSerializers(BigIntegerSerializer::class)\n\nimport java.math.BigInteger\nimport kotlinx.serialization.Serializable\nimport kotlinx.serialization.UseSerializers\nimport kotlinx.serialization.json.jsonPrimitive\n\n@Serializable\ndata class Root(\n    val id: BigInteger,\n)\n\n/** Reads and writes integers beyond 64 bits as bare JSON numbers. */\nobject BigIntegerSerializer : kotlinx.serialization.KSerializer<BigInteger> {\n    override val descriptor = kotlinx.serialization.descriptors.PrimitiveSerialDescriptor(\"java.math.BigInteger\", kotlinx.serialization.descriptors.PrimitiveKind.STRING)\n\n    override fun deserialize(decoder: kotlinx.serialization.encoding.Decoder): BigInteger =\n        BigInteger((decoder as kotlinx.serialization.json.JsonDecoder).decodeJsonElement().jsonPrimitive.content)\n\n    @OptIn(kotlinx.serialization.ExperimentalSerializationApi::class)\n    override fun serialize(encoder: kotlinx.serialization.encoding.Encoder, value: BigInteger) =\n        (encoder as kotlinx.serialization.json.JsonEncoder).encodeJsonElement(kotlinx.serialization.json.JsonUnquotedLiteral(value.toString()))\n}" }, source: 'by hand; compiled with Kotlin 2.4 and kotlinx.serialization 1.13, decoded and encoded back' },
  ],
  'json-to-csharp': [
    { args: { input: PETS, rootName: 'User' }, expect: { text: "#nullable enable\n\nusing System.Collections.Generic;\nusing System.Text.Json.Serialization;\n\npublic class User\n{\n    [JsonPropertyName(\"id\")]\n    public long Id { get; set; }\n\n    [JsonPropertyName(\"name\")]\n    public string Name { get; set; } = default!;\n\n    [JsonPropertyName(\"tags\")]\n    public List<string> Tags { get; set; } = default!;\n\n    [JsonPropertyName(\"pets\")]\n    public List<PetsItem> Pets { get; set; } = default!;\n}\n\npublic class PetsItem\n{\n    [JsonPropertyName(\"name\")]\n    public string Name { get; set; } = default!;\n\n    [JsonPropertyName(\"age\")]\n    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]\n    public long? Age { get; set; }\n}" }, source: 'by hand; compiled on .NET 8, read and written back with System.Text.Json' },
    { title: 'object member names get a suffix, and 10.0 is a double', args: { input: '{"price":10.0,"toString":"x","note":null}' }, expect: { text: "#nullable enable\n\nusing System.Text.Json.Serialization;\n\npublic class Root\n{\n    [JsonPropertyName(\"price\")]\n    public double Price { get; set; }\n\n    [JsonPropertyName(\"toString\")]\n    public string ToStringValue { get; set; } = default!;\n\n    [JsonPropertyName(\"note\")]\n    public object? Note { get; set; }\n}" }, source: 'by hand; compiled on .NET 8, read and written back with System.Text.Json' },
    { title: 'keepNulls writes optional properties back as null', args: { input: '{"rows":[{"a":null,"b":1},{"b":2}]}', keepNulls: true }, expect: { text: "#nullable enable\n\nusing System.Collections.Generic;\nusing System.Text.Json.Serialization;\n\npublic class Root\n{\n    [JsonPropertyName(\"rows\")]\n    public List<RowsItem> Rows { get; set; } = default!;\n}\n\npublic class RowsItem\n{\n    [JsonPropertyName(\"a\")]\n    public object? A { get; set; }\n\n    [JsonPropertyName(\"b\")]\n    public long B { get; set; }\n}" }, source: 'by hand; compiled on .NET 8, read and written back with System.Text.Json' },
    { title: 'integers beyond 64 bits become BigInteger with a converter', args: { input: '{"id":12345678901234567890}' }, expect: { text: "#nullable enable\n\nusing System.Numerics;\nusing System.Text.Json.Serialization;\n\npublic class Root\n{\n    [JsonPropertyName(\"id\")]\n    [JsonConverter(typeof(BigIntegerConverter))]\n    public BigInteger Id { get; set; }\n}\n\n/// <summary>Reads and writes integers beyond 64 bits as bare JSON numbers.</summary>\npublic sealed class BigIntegerConverter : JsonConverter<BigInteger>\n{\n    public override BigInteger Read(ref global::System.Text.Json.Utf8JsonReader reader, global::System.Type typeToConvert, global::System.Text.Json.JsonSerializerOptions options)\n    {\n        using var document = global::System.Text.Json.JsonDocument.ParseValue(ref reader);\n        return BigInteger.Parse(document.RootElement.GetRawText(), global::System.Globalization.CultureInfo.InvariantCulture);\n    }\n\n    public override void Write(global::System.Text.Json.Utf8JsonWriter writer, BigInteger value, global::System.Text.Json.JsonSerializerOptions options) =>\n        writer.WriteRawValue(value.ToString(global::System.Globalization.CultureInfo.InvariantCulture));\n}" }, source: 'by hand; compiled on .NET 8, read and written back with System.Text.Json' },
  ],
  'json-to-swift': [
    { args: { input: '{"user_id":1,"name":"Ada","pets":[{"name":"Rex","age":3},{"name":"Tom"}]}' }, expect: { text: "struct Root: Codable {\n    let userId: Int\n    let name: String\n    let pets: [PetsItem]\n\n    enum CodingKeys: String, CodingKey {\n        case userId = \"user_id\"\n        case name\n        case pets\n    }\n}\n\nstruct PetsItem: Codable {\n    let name: String\n    let age: Int?\n}" }, source: 'by hand; type-checked with swiftc' },
    { title: 'integers beyond 64 bits get a note, since Int cannot hold them', args: { input: '{"id":12345678901234567890}' }, expect: { text: "// Note: \"id\" holds integers beyond 64 bits; Int cannot hold them, so JSONDecoder rejects them.\n\nstruct Root: Codable {\n    let id: Int\n}" }, source: 'by hand' },
  ],
  'json-to-dart': [
    { args: { input: PETS, rootName: 'User' }, expect: { text: "class User {\n  final int id;\n  final String name;\n  final List<String> tags;\n  final List<PetsItem> pets;\n\n  const User({\n    required this.id,\n    required this.name,\n    required this.tags,\n    required this.pets,\n  });\n\n  factory User.fromJson(Map<String, dynamic> json) => User(\n        id: json['id'] as int,\n        name: json['name'] as String,\n        tags: (json['tags'] as List<dynamic>).map((v) => v as String).toList(),\n        pets: (json['pets'] as List<dynamic>).map((v) => PetsItem.fromJson(v as Map<String, dynamic>)).toList(),\n      );\n\n  Map<String, dynamic> toJson() => {\n        'id': id,\n        'name': name,\n        'tags': tags,\n        'pets': pets.map((v) => v.toJson()).toList(),\n      };\n}\n\nclass PetsItem {\n  final String name;\n  final int? age;\n\n  const PetsItem({\n    required this.name,\n    this.age,\n  });\n\n  factory PetsItem.fromJson(Map<String, dynamic> json) => PetsItem(\n        name: json['name'] as String,\n        age: json['age'] == null ? null : json['age'] as int,\n      );\n\n  Map<String, dynamic> toJson() => {\n        'name': name,\n        'age': age,\n      };\n}" }, source: 'by hand; dart analyze reports no issues' },
  ],
  'json-to-zod': [
    { args: { input: PETS, rootName: 'User' }, expect: { text: "import { z } from 'zod';\n\nexport const PetsItem = z.object({\n  name: z.string(),\n  age: z.number().int().optional(),\n});\nexport type PetsItem = z.infer<typeof PetsItem>;\n\nexport const User = z.object({\n  id: z.number().int(),\n  name: z.string(),\n  tags: z.array(z.string()),\n  pets: z.array(PetsItem),\n});\nexport type User = z.infer<typeof User>;" }, source: 'by hand; type-checked with tsc against zod 4' },
    { title: 'mixed values become a union', args: { input: '{"values":[1,"a",null]}' }, expect: { text: "import { z } from 'zod';\n\nexport const Root = z.object({\n  values: z.array(z.union([z.string(), z.number().int()]).nullable()),\n});\nexport type Root = z.infer<typeof Root>;" }, source: 'by hand; type-checked with tsc against zod 4' },
  ],
  'json-to-php': [
    { args: { input: PETS, rootName: 'User' }, expect: { text: "<?php\n\ndeclare(strict_types=1);\n\nfinal class PetsItem\n{\n    public function __construct(\n        public string $name,\n        public ?int $age = null,\n    ) {\n    }\n\n    public static function fromArray(array $data): self\n    {\n        return new self(\n            name: $data['name'],\n            age: $data['age'] ?? null,\n        );\n    }\n}\n\nfinal class User\n{\n    /**\n     * @param list<string> $tags\n     * @param list<PetsItem> $pets\n     */\n    public function __construct(\n        public int $id,\n        public string $name,\n        public array $tags,\n        public array $pets,\n    ) {\n    }\n\n    public static function fromArray(array $data): self\n    {\n        return new self(\n            id: $data['id'],\n            name: $data['name'],\n            tags: $data['tags'],\n            pets: array_map(static fn (array $v): PetsItem => PetsItem::fromArray($v), $data['pets']),\n        );\n    }\n}" }, source: 'by hand; php -l' },
  ],
  'json-schema': [
    {
      args: { input: PETS },
      expect: {
        data: {
          $schema: 'https://json-schema.org/draft/2020-12/schema',
          type: 'object',
          properties: {
            id: { type: 'integer' }, name: { type: 'string' }, tags: { type: 'array', items: { type: 'string' } },
            pets: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, age: { type: 'integer' } }, required: ['name'] } },
          },
          required: ['id', 'name', 'tags', 'pets'],
        },
      },
      source: 'by hand',
    },
    {
      title: 'integers and decimals merge to number',
      args: { input: '[{"a":1},{"a":1.5}]' },
      expect: { data: { type: 'array', items: { type: 'object', properties: { a: { type: 'number' } }, required: ['a'] } } },
      source: 'by hand',
    },
  ],
  'json-diff': [
    {
      args: { before: '{"name":"Ada","age":36,"tags":["a","b"]}', after: '{"age":37,"name":"Ada","tags":["a"],"city":"London"}' },
      expect: { text: '~ $.age: 36 -> 37\n- $.tags[1]: "b"\n+ $.city: "London"', data: { identical: false, added: 1, removed: 1, changed: 1 } },
      source: 'by hand',
    },
    { title: 'key order and spacing do not matter', args: { before: '{"a":1,"b":[1,2]}', after: '{ "b": [1, 2], "a": 1 }' }, expect: { text: 'identical' } },
    { title: 'invalid JSON is an error', args: { before: '{"a":1}', after: '{oops}' }, expect: { error: 'Invalid JSON in "after"' } },
  ],

  // ------------------------------------------------------------------ YAML and XML
  'yaml-to-json': [
    {
      args: { input: 'name: Ada\nage: 36\nactive: yes\nlanguages:\n  - en\n  - fr\naddress: {city: London, zip: "N1"}\nnote: |\n  line one\n  line two\n# comment\nempty: null\nversion: 1.10\n' },
      expect: { data: { name: 'Ada', age: 36, active: 'yes', languages: ['en', 'fr'], address: { city: 'London', zip: 'N1' }, note: 'line one\nline two\n', empty: null, version: 1.1 } },
      source: 'PyYAML safe_load, except active: PyYAML (YAML 1.1) reads yes as true, the YAML 1.2 core schema keeps it a string',
    },
    {
      title: 'YAML 1.2 numbers and block scalars',
      args: { input: 'hex: 0x1F\noct: 0o17\nexp: 1e3\nfolded: >\n  a\n  b\n\n  c\nstrip: >-\n  x\n   y\n' },
      expect: { data: { hex: 31, oct: 15, exp: 1000, folded: 'a b\nc\n', strip: 'x\n y' } },
      source: 'YAML 1.2.2 spec: core schema (10.3) and folding (8.1.3); PyYAML agrees on the block scalars',
    },
    { title: 'anchors are rejected', args: { input: 'base: &b {a: 1}\nother: *b\n' }, expect: { error: 'anchors and aliases' } },
  ],
  'json-to-yaml': [
    {
      args: { input: '{"name":"Ada","age":36,"zip":"0123","flag":"true","tags":["x","y: z"],"empty":[],"nested":{"k":null}}' },
      expect: { text: 'name: Ada\nage: 36\nzip: "0123"\nflag: "true"\ntags:\n  - x\n  - "y: z"\nempty: []\nnested:\n  k: null' },
      source: 'PyYAML safe_load of the output gives back the input',
    },
  ],
  'yaml-formatter': [
    {
      args: { input: 'name:   Ada   # who\nlist: [1, 2,  3]\nmap:\n    a: \'x\'\n    b: "y"\n' },
      expect: { text: 'name: Ada\nlist:\n  - 1\n  - 2\n  - 3\nmap:\n  a: x\n  b: "y"' },
      source: 'by hand; "y" stays quoted because YAML 1.1 readers take a bare y as true',
    },
  ],
  'xml-formatter': [
    {
      args: { input: '<root><item id="1"><name>Ada</name></item><item id="2"/><p>Hi <b>there</b></p></root>' },
      expect: { text: '<root>\n  <item id="1">\n    <name>Ada</name>\n  </item>\n  <item id="2"/>\n  <p>Hi <b>there</b></p>\n</root>' },
      source: 'by hand; mixed content in <p> is left as it is',
    },
    { title: 'indent 4', args: { input: '<a><b>x</b></a>', indent: 4 }, expect: { text: '<a>\n    <b>x</b>\n</a>' } },
    { title: 'malformed XML is an error', args: { input: '<a><b></a>' }, expect: { error: 'does not match' } },
  ],
  'xml-validator': [
    { args: { input: '<?xml version="1.0"?>\n<root><a>1</a></root>' }, expect: { text: 'valid', data: { valid: true, root: 'root' } } },
    {
      title: 'mismatched end tag',
      args: { input: '<root>\n  <a>1</b>\n</root>' },
      expect: { data: { valid: false, line: 2, column: 7 }, contains: ['</b> does not match the open <a>'] },
      source: 'Python xml.dom.minidom (expat) also reports a mismatched tag on line 2',
    },
    {
      title: 'two root elements',
      args: { input: '<a/><b/>' },
      expect: { data: { valid: false, line: 1, column: 5 } },
      source: 'expat: "junk after document element", 0-based column 4',
    },
    {
      title: 'HTML entities are not defined in XML',
      args: { input: '<a>&nbsp;</a>' },
      expect: { data: { valid: false, line: 1, column: 4 }, contains: ['&nbsp;'] },
      source: 'expat: "undefined entity", 0-based column 3',
    },
  ],

  // ------------------------------------------------------------------ SQL
  'csv-to-sql': [
    {
      args: { input: 'id,name,zip,note\n1,O\'Brien,0123,\n2,Ada,10001,hi', table: 'public.users' },
      expect: {
        text: 'INSERT INTO "public"."users" ("id", "name", "zip", "note") VALUES (1, \'O\'\'Brien\', \'0123\', NULL);\nINSERT INTO "public"."users" ("id", "name", "zip", "note") VALUES (2, \'Ada\', 10001, \'hi\');',
        data: { rows: 2, statements: 2 },
      },
      source: 'by hand: SQL-92 doubles quotes; a leading zero keeps 0123 as text',
    },
    {
      title: 'MySQL, two rows per statement',
      args: { input: 'id,name\n1,a\\b\n2,c', table: 't', dialect: 'mysql', rowsPerStatement: 2 },
      expect: { text: 'INSERT INTO `t` (`id`, `name`) VALUES\n  (1, \'a\\\\b\'),\n  (2, \'c\');' },
      source: 'MySQL manual 11.1.1: backslash is an escape character in string literals',
    },
    {
      title: 'SQL Server',
      args: { input: 'id,name\n1,Zoë', table: 't', dialect: 'sqlserver' },
      expect: { text: 'INSERT INTO [t] ([id], [name]) VALUES (1, N\'Zoë\');' },
    },
  ],
  'json-to-sql': [
    {
      args: { input: '[{"id":1,"name":"Ada","active":true},{"id":2,"tags":["x"],"name":null}]', table: 'users' },
      expect: {
        text: 'INSERT INTO "users" ("id", "name", "active", "tags") VALUES (1, \'Ada\', TRUE, NULL);\nINSERT INTO "users" ("id", "name", "active", "tags") VALUES (2, NULL, NULL, \'["x"]\');',
        data: { columns: ['id', 'name', 'active', 'tags'] },
      },
      source: 'by hand',
    },
    { title: 'an array of non-objects is an error', args: { input: '[1,2]', table: 't' }, expect: { error: 'array of objects' } },
  ],
  'sql-in-clause': [
    { title: 'numbers, repeats dropped', args: { input: '3\n1\n2\n3\n', column: 'id' }, expect: { text: 'id IN (3, 1, 2)', data: { count: 3, type: 'number' } } },
    {
      title: 'text, negated',
      args: { input: 'O\'Brien\nSmith\n007', column: 'name', negate: true },
      expect: { text: 'name NOT IN (\'O\'\'Brien\', \'Smith\', \'007\')', data: { type: 'text' } },
      source: 'by hand: 007 has a leading zero, so every value is text',
    },
    { title: 'type number with text values is an error', args: { input: '12\nabc', type: 'number' }, expect: { error: '"abc" is not a plain decimal' } },
  ],

  // ------------------------------------------------------------------ Mock data
  'mock-data-generator': [
    {
      title: 'random: checks shape only',
      args: { fields: 'id:id(100)\nname:full-name\nage:int(18,65)\nemail:email', count: 3 },
      expect: { data: { count: 3, fields: ['id', 'name', 'age', 'email'] }, matches: '"id": 102,[\\s\\S]*"email": "[a-z]+\\.[a-z]+\\d{1,3}@example\\.(com|org|net)"\\n  }\\n]$' },
    },
    {
      title: 'CSV with fixed ranges',
      args: { fields: 'id:id; n:int(5,5); day:date(2024-01-01,2024-01-01); e:enum(only one)', count: 2, format: 'csv' },
      expect: { text: 'id,n,day,e\n1,5,2024-01-01,only one\n2,5,2024-01-01,only one' },
      source: 'ranges of one value make the output deterministic',
    },
    { title: 'an unknown type is an error', args: { fields: 'x:color' }, expect: { error: 'unknown type "color"' } },
  ],

  // ------------------------------------------------------------------ Statistics
  'statistics-calculator': [
    {
      args: { input: '2, 4, 4, 4, 5, 5, 7, 9' },
      expect: {
        data: { count: 8, sum: 40, mean: 5, median: 4.5, mode: [4], min: 2, max: 9, range: 7, q1: 4, q3: 5.5, iqr: 1.5, populationVariance: 4, populationStdDev: 2, sampleVariance: 4.57142857143, sampleStdDev: 2.1380899353 },
      },
      source: 'Python statistics: pvariance, variance, stdev, quantiles(method="inclusive")',
    },
    {
      title: 'one value has no sample variance',
      args: { input: '42' },
      expect: { data: { count: 1, mean: 42, mode: [], sampleVariance: null }, contains: ['sampleVariance: undefined'] },
    },
    { title: 'a non-number is an error', args: { input: '1 2 x' }, expect: { error: '"x" is not a number' } },
  ],
  'percentile-calculator': [
    { args: { input: '15 20 35 40 50', percentile: 40 }, expect: { text: '29' }, source: 'Python statistics.quantiles(n=5, method="inclusive")' },
    { title: 'exclusive (PERCENTILE.EXC)', args: { input: '15 20 35 40 50', percentile: 40, method: 'exclusive' }, expect: { text: '26' }, source: 'Python statistics.quantiles(n=5, method="exclusive")' },
    { title: 'nearest rank', args: { input: '15 20 35 40 50', percentile: 40, method: 'nearest-rank' }, expect: { text: '20' }, source: 'Wikipedia "Percentile", nearest-rank worked example' },
    { title: 'exclusive cannot reach the extremes', args: { input: '15 20 35 40 50', percentile: 5, method: 'exclusive' }, expect: { error: 'exclusive method needs a percentile between' } },
  ],
};
