/**
 * sequelize-pgvector
 *
 * A Sequelize plugin for PostgreSQL pgvector extension.
 * Provides native support for vector embeddings and similarity search.
 *
 * Features:
 * - Custom VECTOR data type for Sequelize models
 * - Distance operators: cosine (<=>), L2 (<->), inner product (<#>)
 * - Model mixin with findSimilar(), createVectorIndex(), and more
 * - Full compatibility with sequelize-apache-age
 *
 * @example
 * ```javascript
 * import { initPgVector } from 'sequelize-pgvector';
 *
 * const pgvector = initPgVector(sequelize);
 *
 * const Document = sequelize.define('Document', {
 *   content: DataTypes.TEXT,
 *   embedding: { type: pgvector.VECTOR(1536) }
 * });
 *
 * pgvector.extendModel(Document);
 *
 * // Find similar documents
 * const similar = await Document.findSimilar(queryEmbedding, { limit: 10 });
 * ```
 */

import { VECTOR, registerVectorType, vectorColumn } from './types/Vector.js';
import {
  VectorOp,
  vectorOperatorMap,
  registerVectorOperators,
  distanceExpression,
  similarityExpression,
  getOperatorClass,
} from './operators/distance.js';
import { VectorModelMixin, createVectorMixin } from './mixins/VectorModel.js';

/**
 * Initialize pgvector support for a Sequelize instance
 *
 * @param {Sequelize} sequelize - Sequelize instance
 * @param {Object} options - Configuration options
 * @returns {Object} pgvector API object
 */
export function initPgVector(sequelize, options = {}) {
  const {
    defaultDimensions = 1536,
    defaultOperator = 'cosine',
    defaultLimit = 10,
  } = options;

  // Register custom operators
  const Op = registerVectorOperators(sequelize);

  // Store reference to sequelize instance
  const instance = {
    sequelize,
    options: {
      defaultDimensions,
      defaultOperator,
      defaultLimit,
    },
  };

  /**
   * Create a VECTOR type with specified dimensions
   *
   * @param {number} dimensions - Number of dimensions
   * @returns {Object} VECTOR type definition
   */
  function createVectorType(dimensions = defaultDimensions) {
    return VECTOR(dimensions);
  }

  /**
   * Apply vector search mixin to a model
   *
   * @param {Model} Model - Sequelize model to extend
   * @param {Object} options - Mixin options
   * @returns {Model} Extended model
   */
  function extendModel(Model, mixinOptions = {}) {
    return VectorModelMixin(Model, {
      defaultColumn: 'embedding',
      defaultOperator,
      defaultLimit,
      ...mixinOptions,
    });
  }

  /**
   * Create vector index on a table
   *
   * @param {string} tableName - Table name
   * @param {string} column - Column name
   * @param {Object} options - Index options
   * @returns {Promise<void>}
   */
  async function createIndex(tableName, column = 'embedding', indexOptions = {}) {
    const {
      method = 'ivfflat',
      operator = defaultOperator,
      lists = 100,
      m = 16,
      efConstruction = 64,
      concurrently = false,
      ifNotExists = true,
    } = indexOptions;

    const indexName = `idx_${tableName}_${column}_vector`;
    const opClass = getOperatorClass(operator);

    let query;
    if (method === 'hnsw') {
      query = `
        CREATE INDEX ${concurrently ? 'CONCURRENTLY' : ''} ${ifNotExists ? 'IF NOT EXISTS' : ''}
        "${indexName}"
        ON "${tableName}"
        USING hnsw (${column} ${opClass})
        WITH (m = ${m}, ef_construction = ${efConstruction})
      `;
    } else {
      query = `
        CREATE INDEX ${concurrently ? 'CONCURRENTLY' : ''} ${ifNotExists ? 'IF NOT EXISTS' : ''}
        "${indexName}"
        ON "${tableName}"
        USING ivfflat (${column} ${opClass})
        WITH (lists = ${lists})
      `;
    }

    await sequelize.query(query.trim());
  }

  /**
   * Drop vector index from a table
   *
   * @param {string} tableName - Table name
   * @param {string} column - Column name
   * @param {Object} options - Options
   * @returns {Promise<void>}
   */
  async function dropIndex(tableName, column = 'embedding', options = {}) {
    const { concurrently = false, ifExists = true } = options;
    const indexName = `idx_${tableName}_${column}_vector`;

    await sequelize.query(`
      DROP INDEX ${concurrently ? 'CONCURRENTLY' : ''} ${ifExists ? 'IF EXISTS' : ''}
      "${indexName}"
    `);
  }

  /**
   * Execute a raw vector similarity search
   *
   * @param {string} tableName - Table to search
   * @param {number[]} embedding - Query vector
   * @param {Object} options - Search options
   * @returns {Promise<Array>} Search results
   */
  async function findSimilar(tableName, embedding, searchOptions = {}) {
    const {
      column = 'embedding',
      limit = defaultLimit,
      threshold = 0.0,
      operator = defaultOperator,
      select = '*',
      where = '',
    } = searchOptions;

    const distExpr = distanceExpression(column, embedding, operator);
    const simExpr = similarityExpression(column, embedding, operator);

    // Build WHERE clause
    const conditions = [`${column} IS NOT NULL`];

    if (threshold > 0) {
      const distThreshold = operator === 'innerProduct'
        ? -threshold
        : 1 - threshold;
      conditions.push(`${distExpr} < ${distThreshold}`);
    }

    if (where) {
      conditions.push(`(${where})`);
    }

    const query = `
      SELECT
        ${select},
        ${simExpr} as similarity,
        ${distExpr} as distance
      FROM "${tableName}"
      WHERE ${conditions.join(' AND ')}
      ORDER BY ${distExpr} ASC
      LIMIT ${limit}
    `;

    const [results] = await sequelize.query(query);
    return results;
  }

  /**
   * Ensure the pgvector extension is installed
   *
   * @returns {Promise<boolean>} True if extension exists or was created
   */
  async function ensureExtension() {
    try {
      await sequelize.query('CREATE EXTENSION IF NOT EXISTS vector');
      return true;
    } catch (error) {
      console.error('Failed to create pgvector extension:', error.message);
      return false;
    }
  }

  /**
   * Check if pgvector extension is available
   *
   * @returns {Promise<boolean>} True if extension is installed
   */
  async function isExtensionInstalled() {
    try {
      const [results] = await sequelize.query(`
        SELECT 1 FROM pg_extension WHERE extname = 'vector'
      `);
      return results.length > 0;
    } catch {
      return false;
    }
  }

  // Return the public API
  return {
    // Type constructors
    VECTOR: createVectorType,
    vectorColumn,

    // Operators
    Op: {
      cosineDistance: VectorOp.cosineDistance,
      l2Distance: VectorOp.l2Distance,
      innerProduct: VectorOp.innerProduct,
      cosineSimilarity: VectorOp.cosineSimilarity,
      l2Similarity: VectorOp.l2Similarity,
    },

    // Model extension
    extendModel,
    VectorModelMixin,
    createVectorMixin,

    // Index management
    createIndex,
    dropIndex,

    // Raw queries
    findSimilar,
    distanceExpression,
    similarityExpression,

    // Extension management
    ensureExtension,
    isExtensionInstalled,

    // Utilities
    getOperatorClass,
    sequelize,

    // For advanced usage
    _internal: {
      instance,
      registerVectorType,
      registerVectorOperators,
      vectorOperatorMap,
    },
  };
}

// Named exports for direct imports
export {
  VECTOR,
  vectorColumn,
  registerVectorType,
  VectorOp,
  vectorOperatorMap,
  registerVectorOperators,
  distanceExpression,
  similarityExpression,
  getOperatorClass,
  VectorModelMixin,
  createVectorMixin,
};

// Default export
export default initPgVector;
