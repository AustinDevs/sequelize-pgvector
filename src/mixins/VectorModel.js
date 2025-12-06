/**
 * VectorModelMixin
 *
 * Adds vector similarity search capabilities to Sequelize models.
 * Provides findSimilar(), createVectorIndex(), and other vector operations.
 */

import { distanceExpression, similarityExpression, getOperatorClass } from '../operators/distance.js';

/**
 * Apply vector search capabilities to a Sequelize model
 *
 * @param {Model} Model - Sequelize model class
 * @param {Object} options - Configuration options
 * @returns {Model} Enhanced model with vector methods
 */
export function VectorModelMixin(Model, options = {}) {
  const {
    defaultColumn = 'embedding',
    defaultOperator = 'cosine',
    defaultLimit = 10,
  } = options;

  /**
   * Find similar records by vector similarity
   *
   * @param {number[]} embedding - Query vector
   * @param {Object} options - Search options
   * @returns {Promise<Array>} Array of similar records with similarity scores
   */
  Model.findSimilar = async function (embedding, searchOptions = {}) {
    const {
      column = defaultColumn,
      limit = defaultLimit,
      threshold = 0.0,
      operator = defaultOperator,
      attributes,
      where = {},
      include,
      order,
      raw = false,
    } = searchOptions;

    const sequelize = this.sequelize;
    const { QueryTypes } = sequelize;
    const tableName = this.getTableName();

    // Build the distance and similarity expressions
    const distExpr = distanceExpression(column, embedding, operator);
    const simExpr = similarityExpression(column, embedding, operator);

    // Build attribute list
    let selectAttrs = '*';
    if (attributes && Array.isArray(attributes)) {
      selectAttrs = attributes.map(attr => `"${attr}"`).join(', ');
    }

    // Build WHERE clause
    let whereClause = '';
    const whereConditions = [];

    // Add threshold filter
    if (threshold > 0) {
      // For cosine: distance < (1 - threshold)
      // For similarity > threshold: distance < (1 - threshold)
      const distanceThreshold = operator === 'innerProduct'
        ? -threshold // Inner product is negated
        : 1 - threshold;
      whereConditions.push(`${distExpr} < ${distanceThreshold}`);
    }

    // Add null check for embedding column
    whereConditions.push(`${column} IS NOT NULL`);

    // Process additional where conditions
    if (Object.keys(where).length > 0) {
      for (const [key, value] of Object.entries(where)) {
        if (value === null) {
          whereConditions.push(`"${key}" IS NULL`);
        } else if (typeof value === 'string') {
          whereConditions.push(`"${key}" = ${sequelize.escape(value)}`);
        } else if (typeof value === 'number') {
          whereConditions.push(`"${key}" = ${value}`);
        } else if (typeof value === 'boolean') {
          whereConditions.push(`"${key}" = ${value}`);
        } else if (Array.isArray(value)) {
          const escaped = value.map(v => sequelize.escape(v)).join(', ');
          whereConditions.push(`"${key}" IN (${escaped})`);
        }
        // For complex conditions, users should use raw queries
      }
    }

    if (whereConditions.length > 0) {
      whereClause = `WHERE ${whereConditions.join(' AND ')}`;
    }

    // Build ORDER BY clause
    let orderClause = `ORDER BY ${distExpr} ASC`;
    if (order) {
      // Allow custom ordering while still including distance
      orderClause = `ORDER BY ${distExpr} ASC`;
    }

    // Build the full query
    const query = `
      SELECT
        ${selectAttrs},
        ${simExpr} as similarity,
        ${distExpr} as distance
      FROM "${tableName}"
      ${whereClause}
      ${orderClause}
      LIMIT ${limit}
    `;

    // Execute query
    const results = await sequelize.query(query, {
      type: QueryTypes.SELECT,
      model: raw ? undefined : Model,
      mapToModel: !raw,
      raw,
    });

    return results;
  };

  /**
   * Find the k nearest neighbors to a vector
   *
   * @param {number[]} embedding - Query vector
   * @param {number} k - Number of neighbors to find
   * @param {Object} options - Additional options
   * @returns {Promise<Array>} Array of k nearest records
   */
  Model.findKNN = async function (embedding, k = 10, options = {}) {
    return this.findSimilar(embedding, { ...options, limit: k });
  };

  /**
   * Create a vector index on a column
   *
   * @param {string} column - Column name to index
   * @param {Object} options - Index options
   * @returns {Promise<void>}
   */
  Model.createVectorIndex = async function (column = defaultColumn, indexOptions = {}) {
    const {
      method = 'ivfflat', // 'ivfflat' or 'hnsw'
      operator = defaultOperator,
      lists = 100, // For IVFFlat
      m = 16, // For HNSW
      efConstruction = 64, // For HNSW
      concurrently = false,
      ifNotExists = true,
    } = indexOptions;

    const sequelize = this.sequelize;
    const tableName = this.getTableName();
    const indexName = `idx_${tableName}_${column}_vector`;
    const opClass = getOperatorClass(operator);

    let indexQuery;

    if (method === 'hnsw') {
      indexQuery = `
        CREATE INDEX ${concurrently ? 'CONCURRENTLY' : ''} ${ifNotExists ? 'IF NOT EXISTS' : ''}
        "${indexName}"
        ON "${tableName}"
        USING hnsw (${column} ${opClass})
        WITH (m = ${m}, ef_construction = ${efConstruction})
      `;
    } else {
      // IVFFlat (default)
      indexQuery = `
        CREATE INDEX ${concurrently ? 'CONCURRENTLY' : ''} ${ifNotExists ? 'IF NOT EXISTS' : ''}
        "${indexName}"
        ON "${tableName}"
        USING ivfflat (${column} ${opClass})
        WITH (lists = ${lists})
      `;
    }

    await sequelize.query(indexQuery.trim());

    console.log(`Created ${method.toUpperCase()} index on ${tableName}.${column}`);
  };

  /**
   * Drop a vector index
   *
   * @param {string} column - Column name
   * @param {Object} options - Options
   * @returns {Promise<void>}
   */
  Model.dropVectorIndex = async function (column = defaultColumn, options = {}) {
    const { concurrently = false, ifExists = true } = options;
    const sequelize = this.sequelize;
    const tableName = this.getTableName();
    const indexName = `idx_${tableName}_${column}_vector`;

    await sequelize.query(`
      DROP INDEX ${concurrently ? 'CONCURRENTLY' : ''} ${ifExists ? 'IF EXISTS' : ''}
      "${indexName}"
    `);

    console.log(`Dropped vector index on ${tableName}.${column}`);
  };

  /**
   * Count records within a similarity threshold
   *
   * @param {number[]} embedding - Query vector
   * @param {number} threshold - Minimum similarity (0-1)
   * @param {Object} options - Options
   * @returns {Promise<number>} Count of matching records
   */
  Model.countSimilar = async function (embedding, threshold = 0.5, options = {}) {
    const { column = defaultColumn, operator = defaultOperator, where = {} } = options;

    const sequelize = this.sequelize;
    const tableName = this.getTableName();
    const distExpr = distanceExpression(column, embedding, operator);

    // Convert similarity threshold to distance threshold
    const distanceThreshold = operator === 'innerProduct'
      ? -threshold
      : 1 - threshold;

    // Build WHERE clause
    const whereConditions = [
      `${column} IS NOT NULL`,
      `${distExpr} < ${distanceThreshold}`,
    ];

    for (const [key, value] of Object.entries(where)) {
      if (typeof value === 'string') {
        whereConditions.push(`"${key}" = ${sequelize.escape(value)}`);
      } else if (typeof value === 'number') {
        whereConditions.push(`"${key}" = ${value}`);
      }
    }

    const query = `
      SELECT COUNT(*) as count
      FROM "${tableName}"
      WHERE ${whereConditions.join(' AND ')}
    `;

    const [result] = await sequelize.query(query, {
      type: sequelize.QueryTypes.SELECT,
    });

    return parseInt(result.count, 10);
  };

  /**
   * Find records with vectors similar to multiple query vectors
   *
   * @param {number[][]} embeddings - Array of query vectors
   * @param {Object} options - Search options
   * @returns {Promise<Map>} Map of embedding index to similar records
   */
  Model.findManySimilar = async function (embeddings, options = {}) {
    const results = new Map();

    // Process in parallel with controlled concurrency
    const concurrency = options.concurrency || 5;
    const chunks = [];

    for (let i = 0; i < embeddings.length; i += concurrency) {
      chunks.push(embeddings.slice(i, i + concurrency));
    }

    let index = 0;
    for (const chunk of chunks) {
      const promises = chunk.map(async (embedding, chunkIndex) => {
        const similar = await this.findSimilar(embedding, options);
        results.set(index + chunkIndex, similar);
      });

      await Promise.all(promises);
      index += chunk.length;
    }

    return results;
  };

  /**
   * Get the average vector for a set of records
   *
   * @param {Object} where - Filter conditions
   * @param {string} column - Vector column name
   * @returns {Promise<number[]|null>} Average vector or null
   */
  Model.getAverageVector = async function (where = {}, column = defaultColumn) {
    const sequelize = this.sequelize;
    const tableName = this.getTableName();

    // Build WHERE clause
    const whereConditions = [`${column} IS NOT NULL`];

    for (const [key, value] of Object.entries(where)) {
      if (typeof value === 'string') {
        whereConditions.push(`"${key}" = ${sequelize.escape(value)}`);
      } else if (typeof value === 'number') {
        whereConditions.push(`"${key}" = ${value}`);
      }
    }

    // PostgreSQL pgvector supports AVG on vectors
    const query = `
      SELECT AVG(${column})::text as avg_vector
      FROM "${tableName}"
      WHERE ${whereConditions.join(' AND ')}
    `;

    const [result] = await sequelize.query(query, {
      type: sequelize.QueryTypes.SELECT,
    });

    if (!result || !result.avg_vector) {
      return null;
    }

    // Parse the vector string
    const vectorStr = result.avg_vector.replace(/^\[|\]$/g, '');
    return vectorStr.split(',').map(Number);
  };

  return Model;
}

/**
 * Create a mixin factory with default options
 *
 * @param {Object} defaultOptions - Default options for all mixins
 * @returns {Function} Mixin factory function
 */
export function createVectorMixin(defaultOptions = {}) {
  return function (Model, options = {}) {
    return VectorModelMixin(Model, { ...defaultOptions, ...options });
  };
}

export default VectorModelMixin;
