import type { Examples } from './types.ts';

// Expected outputs were checked by hand against the format specs (TOML 1.0, RFC 9309,
// the sitemaps protocol, RFC 9116, JSON Schema 2020-12, OpenAPI 3.0).

export const configFormatsExamples: Examples = {
  "toml-to-json": [
    { title: "A table, an array of tables and a date", args: {"input":"title = \"Site\"\n\n[server]\nhost = \"localhost\"\nport = 8_080\n\n[[users]]\nname = \"Ana\"\nsince = 2024-05-01\n\n[[users]]\nname = \"Ben\"\n"}, expect: { text: "{\n  \"title\": \"Site\",\n  \"server\": {\n    \"host\": \"localhost\",\n    \"port\": 8080\n  },\n  \"users\": [\n    {\n      \"name\": \"Ana\",\n      \"since\": \"2024-05-01\"\n    },\n    {\n      \"name\": \"Ben\"\n    }\n  ]\n}" } },
    { title: "A key defined twice is an error", args: {"input":"a = 1\na = 2"}, expect: { error: "TOML line 2: the key \"a\" is defined twice" } },
  ],
  "json-to-toml": [
    { title: "Nested objects become tables", args: {"input":"{\"name\":\"app\",\"debug\":false,\"db\":{\"host\":\"db.local\",\"ports\":[5432,5433]},\"plugins\":[{\"id\":\"a\"},{\"id\":\"b\"}]}"}, expect: { text: "name = \"app\"\ndebug = false\n\n[db]\nhost = \"db.local\"\nports = [5432, 5433]\n\n[[plugins]]\nid = \"a\"\n\n[[plugins]]\nid = \"b\"" } },
  ],
  "yaml-to-toml": [
    { title: "A YAML config as TOML", args: {"input":"package:\n  name: demo\n  version: \"0.1.0\"\ndependencies:\n  serde: \"1.0\"\n"}, expect: { text: "[package]\nname = \"demo\"\nversion = \"0.1.0\"\n\n[dependencies]\nserde = \"1.0\"" } },
  ],
  "toml-to-yaml": [
    { title: "A Cargo.toml as YAML", args: {"input":"[package]\nname = \"demo\"\nversion = \"0.1.0\"\nedition = \"2021\"\n\n[dependencies]\nserde = { version = \"1\", features = [\"derive\"] }\n"}, expect: { text: "package:\n  name: demo\n  version: \"0.1.0\"\n  edition: \"2021\"\ndependencies:\n  serde:\n    version: \"1\"\n    features:\n      - derive" } },
  ],
  "ini-to-json": [
    { title: "Sections, comments and typed values", args: {"input":"; app settings\nname = demo\n\n[database]\nhost = localhost\nport = 5432\nssl = true\n","types":true}, expect: { text: "{\n  \"name\": \"demo\",\n  \"database\": {\n    \"host\": \"localhost\",\n    \"port\": 5432,\n    \"ssl\": true\n  }\n}" } },
  ],
  "json-to-ini": [
    { title: "Objects become sections", args: {"input":"{\"name\":\"demo\",\"database\":{\"host\":\"localhost\",\"port\":5432}}"}, expect: { text: "name = demo\n\n[database]\nhost = localhost\nport = 5432" } },
  ],
  "properties-to-yaml": [
    { title: "Spring properties as nested YAML", args: {"input":"# server\nserver.port=8080\nspring.datasource.url=jdbc:postgresql://localhost/app\nspring.profiles.active[0]=dev\nspring.profiles.active[1]=local\n"}, expect: { text: "server:\n  port: \"8080\"\nspring:\n  datasource:\n    url: \"jdbc:postgresql://localhost/app\"\n  profiles:\n    active:\n      - dev\n      - local" } },
  ],
  "yaml-to-properties": [
    { title: "Nested YAML as dotted keys", args: {"input":"server:\n  port: 8080\napp:\n  name: Demo App\n  tags:\n    - a\n    - b\n"}, expect: { text: "server.port=8080\napp.name=Demo App\napp.tags[0]=a\napp.tags[1]=b" } },
  ],
  "plist-to-json": [
    { title: "An Info.plist fragment", args: {"input":"<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<plist version=\"1.0\">\n<dict>\n  <key>CFBundleName</key>\n  <string>Demo</string>\n  <key>CFBundleVersion</key>\n  <integer>42</integer>\n  <key>LSRequiresIPhoneOS</key>\n  <true/>\n  <key>UIDeviceFamily</key>\n  <array>\n    <integer>1</integer>\n    <integer>2</integer>\n  </array>\n</dict>\n</plist>\n"}, expect: { text: "{\n  \"CFBundleName\": \"Demo\",\n  \"CFBundleVersion\": 42,\n  \"LSRequiresIPhoneOS\": true,\n  \"UIDeviceFamily\": [\n    1,\n    2\n  ]\n}" } },
  ],
  "json-to-plist": [
    { title: "JSON as an XML property list", args: {"input":"{\"name\":\"Demo\",\"build\":7,\"beta\":false,\"ratio\":1.5}"}, expect: { text: "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n<plist version=\"1.0\">\n<dict>\n\t<key>name</key>\n\t<string>Demo</string>\n\t<key>build</key>\n\t<integer>7</integer>\n\t<key>beta</key>\n\t<false/>\n\t<key>ratio</key>\n\t<real>1.5</real>\n</dict>\n</plist>" } },
  ],
  "json5-to-json": [
    { title: "Comments, trailing commas and hex", args: {"input":"{\n  // the port\n  port: 0x1F90,\n  hosts: ['a', 'b',],\n  /* off for now */\n  debug: false,\n}"}, expect: { text: "{\n  \"port\": 8080,\n  \"hosts\": [\n    \"a\",\n    \"b\"\n  ],\n  \"debug\": false\n}" } },
    { title: "A tsconfig.json with comments", args: {"input":"{\n  \"compilerOptions\": {\n    \"strict\": true, // always\n  },\n}","indent":0}, expect: { text: "{\"compilerOptions\":{\"strict\":true}}" } },
  ],
  "jsonl-to-json": [
    { title: "Lines become an array", args: {"input":"{\"id\":1,\"ok\":true}\n{\"id\":2,\"ok\":false}\n"}, expect: { text: "[\n  {\n    \"id\": 1,\n    \"ok\": true\n  },\n  {\n    \"id\": 2,\n    \"ok\": false\n  }\n]" } },
    { title: "A bad line is reported by number", args: {"input":"{\"id\":1}\n{id:2}\n"}, expect: { error: "Line 2: Invalid JSON: expected a property name in double quotes at line 1, column 2, found \"i\"" } },
  ],
  "json-to-jsonl": [
    { title: "An array becomes one value per line", args: {"input":"[{\"id\":1,\"tags\":[\"a\"]},{\"id\":2,\"tags\":[]}]"}, expect: { text: "{\"id\":1,\"tags\":[\"a\"]}\n{\"id\":2,\"tags\":[]}" } },
  ],
  "env-to-json": [
    { title: "Quotes, comments and export", args: {"input":"# app\nexport NODE_ENV=production\nPORT=3000\nGREETING=\"hello world\"\nRAW='$NOT_EXPANDED'\n"}, expect: { text: "{\n  \"NODE_ENV\": \"production\",\n  \"PORT\": \"3000\",\n  \"GREETING\": \"hello world\",\n  \"RAW\": \"$NOT_EXPANDED\"\n}" } },
    { title: "As Compose environment", args: {"input":"PORT=3000\nDEBUG=false\n","to":"compose"}, expect: { text: "environment:\n  PORT: \"3000\"\n  DEBUG: \"false\"" } },
  ],
  "json-to-env": [
    { title: "Values with spaces are quoted", args: {"input":"{\"PORT\":3000,\"NAME\":\"My App\",\"EMPTY\":\"\"}"}, expect: { text: "PORT=3000\nNAME='My App'\nEMPTY=" } },
  ],
  "xml-to-json": [
    { title: "Attributes, text and repeated elements", args: {"input":"<library name=\"City\">\n  <book id=\"1\">Dune</book>\n  <book id=\"2\">Emma</book>\n</library>"}, expect: { text: "{\n  \"library\": {\n    \"@name\": \"City\",\n    \"book\": [\n      {\n        \"@id\": \"1\",\n        \"#text\": \"Dune\"\n      },\n      {\n        \"@id\": \"2\",\n        \"#text\": \"Emma\"\n      }\n    ]\n  }\n}" } },
  ],
  "json-to-xml": [
    { title: "Arrays repeat the element", args: {"input":"{\"order\":{\"@id\":\"7\",\"item\":[\"tea\",\"cake\"],\"total\":4.5}}"}, expect: { text: "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<order id=\"7\">\n  <item>tea</item>\n  <item>cake</item>\n  <total>4.5</total>\n</order>" } },
  ],
  "xml-to-csv": [
    { title: "Repeated records become rows", args: {"input":"<people>\n  <person id=\"1\"><name>Ana</name><city>Leeds</city></person>\n  <person id=\"2\"><name>Ben</name><city>York</city></person>\n</people>"}, expect: { text: "@id,name,city\n1,Ana,Leeds\n2,Ben,York" } },
  ],
  "csv-to-xml": [
    { title: "Rows become records", args: {"input":"name,age\nAna,34\nBen,29\n"}, expect: { text: "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<rows>\n  <row>\n    <name>Ana</name>\n    <age>34</age>\n  </row>\n  <row>\n    <name>Ben</name>\n    <age>29</age>\n  </row>\n</rows>" } },
  ],
  "hcl-to-json": [
    { title: "A Terraform resource", args: {"input":"variable \"region\" {\n  type    = string\n  default = \"eu-west-2\"\n}\n\nresource \"aws_s3_bucket\" \"logs\" {\n  bucket = \"logs-${var.env}\"\n  tags = {\n    Team = \"ops\"\n  }\n  count = var.enabled ? 1 : 0\n}\n"}, expect: { text: "{\n  \"variable\": {\n    \"region\": {\n      \"type\": \"string\",\n      \"default\": \"eu-west-2\"\n    }\n  },\n  \"resource\": {\n    \"aws_s3_bucket\": {\n      \"logs\": {\n        \"bucket\": \"logs-${var.env}\",\n        \"tags\": {\n          \"Team\": \"ops\"\n        },\n        \"count\": \"${var.enabled ? 1 : 0}\"\n      }\n    }\n  }\n}" } },
    { title: "Repeated blocks become a list", args: {"input":"ingress {\n  port = 80\n}\ningress {\n  port = 443\n}\n","indent":0}, expect: { text: "{\"ingress\":[{\"port\":80},{\"port\":443}]}" } },
    { title: "An attribute set twice is an error", args: {"input":"a = 1\na = 2"}, expect: { error: "HCL line 2: the attribute \"a\" is set twice" } },
  ],
};
