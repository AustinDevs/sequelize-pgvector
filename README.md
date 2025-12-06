# sequelize-pgvector

A Sequelize plugin for PostgreSQL's [pgvector](https://github.com/pgvector/pgvector) extension. Enables native vector similarity search in your Sequelize models.

## Features

- Custom `VECTOR` data type for Sequelize models
- Distance operators: cosine (`<=>`), L2/Euclidean (`<->`), inner product (`<#>`)
- Model mixin with `findSimilar()`, `findKNN()`, `createVectorIndex()`, and more
- Support for IVFFlat and HNSW indexes
- Full compatibility with [sequelize-apache-age](https://github.com/AustinDevs/sequelize-apache-age)

## Installation

```bash
npm install sequelize-pgvector
```

**Requirements:**
- PostgreSQL 11+ with pgvector extension
- Sequelize 6.x
- pg 8.x

## Quick Start

```javascript
import { Sequelize, DataTypes } from 'sequelize';
import { initPgVector } from 'sequelize-pgvector';

// Initialize Sequelize
const sequelize = new Sequelize(process.env.DATABASE_URL);

// Initialize pgvector plugin
const pgvector = initPgVector(sequelize);

// Ensure pgvector extension is installed
await pgvector.ensureExtension();

// Define a model with vector column
const Document = sequelize.define('Document', {
  id: {
    type: DataTypes.INTEGER,
    primaryKey: true,
    autoIncrement: true
  },
  content: {
    type: DataTypes.TEXT,
    allowNull: false
  },
  embedding: {
    type: pgvector.VECTOR(1536), // OpenAI embedding dimensions
    allowNull: true
  }
});

// Add vector search methods to the model
pgvector.extendModel(Document);

// Sync and create index
await Document.sync();
await Document.createVectorIndex('embedding', {
  method: 'ivfflat',
  lists: 100,
  operator: 'cosine'
});
```

## Usage

### Finding Similar Records

```javascript
// Get embedding from OpenAI or other provider
const queryEmbedding = await openai.embeddings.create({
  model: 'text-embedding-ada-002',
  input: 'What are the requirements for enrollment?'
});

// Find 10 most similar documents
const similar = await Document.findSimilar(queryEmbedding.data[0].embedding, {
  limit: 10,
  threshold: 0.7, // Minimum similarity (0-1)
  operator: 'cosine' // 'cosine', 'l2', or 'innerProduct'
});

// Results include similarity scores
similar.forEach(doc => {
  console.log(`${doc.content} - Similarity: ${doc.similarity}`);
});
```

### With Additional Filters

```javascript
const results = await Document.findSimilar(embedding, {
  limit: 5,
  threshold: 0.5,
  where: {
    status: 'published',
    category: 'faq'
  }
});
```

### K-Nearest Neighbors

```javascript
// Find k nearest neighbors
const neighbors = await Document.findKNN(embedding, 5);
```

### Count Similar Records

```javascript
const count = await Document.countSimilar(embedding, 0.8); // threshold = 0.8
```

### Average Vector

```javascript
const avgVector = await Document.getAverageVector({
  category: 'documentation'
});
```

## Index Management

### Create IVFFlat Index (faster build, good for most cases)

```javascript
await Document.createVectorIndex('embedding', {
  method: 'ivfflat',
  lists: 100, // Number of lists (rule of thumb: rows / 1000)
  operator: 'cosine'
});
```

### Create HNSW Index (better recall, slower build)

```javascript
await Document.createVectorIndex('embedding', {
  method: 'hnsw',
  m: 16,              // Max connections per layer
  efConstruction: 64, // Build-time search width
  operator: 'cosine'
});
```

### Drop Index

```javascript
await Document.dropVectorIndex('embedding');
```

## Raw Queries

For complex queries, use the raw query helpers:

```javascript
import { distanceExpression, similarityExpression } from 'sequelize-pgvector';

// Build custom queries
const distance = distanceExpression('embedding', queryVector, 'cosine');
const similarity = similarityExpression('embedding', queryVector, 'cosine');

const results = await sequelize.query(`
  SELECT *, ${similarity} as sim
  FROM documents
  WHERE ${distance} < 0.5
  ORDER BY ${distance}
  LIMIT 10
`);
```

## Using with sequelize-apache-age

This plugin is fully compatible with [sequelize-apache-age](https://github.com/AustinDevs/sequelize-apache-age) for knowledge graph support:

```javascript
import { initApacheAGE } from 'sequelize-apache-age';
import { initPgVector } from 'sequelize-pgvector';

const sequelize = new Sequelize(DATABASE_URL);

// Initialize both plugins
const age = initApacheAGE(sequelize, { graphName: 'my_graph' });
const pgvector = initPgVector(sequelize);

// Create a model that's both a graph vertex and has vector search
const Entity = sequelize.define('Entity', {
  id: { type: DataTypes.UUID, primaryKey: true },
  name: DataTypes.TEXT,
  type: DataTypes.STRING,
  embedding: { type: pgvector.VECTOR(1536) }
});

// Add vector search to the model
pgvector.extendModel(Entity);

// Now you can do both!
const similar = await Entity.findSimilar(queryVector, { limit: 10 });
const graphResults = await age.query('MATCH (e:Entity) RETURN e');
```

## API Reference

### `initPgVector(sequelize, options)`

Initialize the plugin with a Sequelize instance.

**Options:**
- `defaultDimensions` (number): Default vector dimensions (default: 1536)
- `defaultOperator` (string): Default distance operator (default: 'cosine')
- `defaultLimit` (number): Default result limit (default: 10)

**Returns:** Plugin API object

### `pgvector.VECTOR(dimensions)`

Create a VECTOR type for model definitions.

### `pgvector.extendModel(Model, options)`

Add vector search methods to a model.

**Options:**
- `defaultColumn` (string): Default embedding column (default: 'embedding')
- `defaultOperator` (string): Default distance operator
- `defaultLimit` (number): Default result limit

### `Model.findSimilar(embedding, options)`

Find records similar to the given embedding.

**Options:**
- `column` (string): Embedding column name
- `limit` (number): Maximum results
- `threshold` (number): Minimum similarity (0-1)
- `operator` (string): Distance operator ('cosine', 'l2', 'innerProduct')
- `where` (object): Additional filter conditions
- `raw` (boolean): Return raw results instead of model instances

### `Model.createVectorIndex(column, options)`

Create a vector similarity index.

**Options:**
- `method` (string): Index type ('ivfflat' or 'hnsw')
- `operator` (string): Distance operator for the index
- `lists` (number): IVFFlat lists parameter
- `m` (number): HNSW m parameter
- `efConstruction` (number): HNSW ef_construction parameter
- `concurrently` (boolean): Create index concurrently
- `ifNotExists` (boolean): Skip if index exists

## Distance Operators

| Operator | Symbol | Description | Best For |
|----------|--------|-------------|----------|
| Cosine | `<=>` | Cosine distance (0-2) | Text embeddings |
| L2 | `<->` | Euclidean distance | Image embeddings |
| Inner Product | `<#>` | Negative inner product | Normalized vectors |

## Performance Tips

1. **Choose the right index:**
   - IVFFlat: Faster to build, good for most use cases
   - HNSW: Better recall, but slower to build and uses more memory

2. **Tune index parameters:**
   - IVFFlat `lists`: Start with `rows / 1000`, adjust based on recall
   - HNSW `m`: 16-64 (higher = better recall, more memory)
   - HNSW `ef_construction`: 64-200 (higher = better quality, slower build)

3. **Use appropriate thresholds:**
   - Cosine: 0.7-0.9 for semantic similarity
   - L2: Depends on your data distribution

4. **Index only after loading data:**
   - Drop index before bulk inserts
   - Recreate after loading completes

## License

MIT
