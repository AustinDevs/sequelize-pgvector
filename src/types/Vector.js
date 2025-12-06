/**
 * Custom VECTOR DataType for Sequelize
 * Provides native support for PostgreSQL pgvector extension
 */

/**
 * Creates a VECTOR type for use in Sequelize model definitions
 * @param {number} dimensions - The number of dimensions for the vector (default: 1536 for OpenAI embeddings)
 * @returns {Object} Sequelize-compatible type definition
 */
export function VECTOR(dimensions = 1536) {
  // Return a type descriptor that Sequelize can use
  return {
    // Key used for type identification
    key: 'VECTOR',

    // Number of dimensions
    dimensions,

    // Convert to SQL type string
    toSql() {
      return `VECTOR(${dimensions})`;
    },

    // Validate incoming value
    validate(value) {
      if (value === null || value === undefined) {
        return true; // Allow null values
      }

      if (!Array.isArray(value)) {
        throw new Error(`Vector must be an array, got ${typeof value}`);
      }

      if (value.length !== dimensions) {
        throw new Error(`Vector must have exactly ${dimensions} dimensions, got ${value.length}`);
      }

      for (let i = 0; i < value.length; i++) {
        if (typeof value[i] !== 'number' || isNaN(value[i])) {
          throw new Error(`Vector element at index ${i} must be a number`);
        }
      }

      return true;
    },

    // Convert JavaScript array to PostgreSQL vector string
    stringify(value) {
      if (value === null || value === undefined) {
        return null;
      }
      return `[${value.join(',')}]`;
    },

    // Parse PostgreSQL vector string to JavaScript array
    parse(value) {
      if (value === null || value === undefined) {
        return null;
      }

      // Handle already-parsed arrays (from some PostgreSQL drivers)
      if (Array.isArray(value)) {
        return value;
      }

      // Parse string format: '[1.0,2.0,3.0]'
      if (typeof value === 'string') {
        const cleaned = value.replace(/^\[|\]$/g, '');
        if (cleaned === '') {
          return [];
        }
        return cleaned.split(',').map(Number);
      }

      throw new Error(`Cannot parse vector value: ${value}`);
    },

    // For Sequelize's internal type system
    toString() {
      return `VECTOR(${dimensions})`;
    }
  };
}

/**
 * Register the VECTOR type with a Sequelize instance
 * This patches the DataTypes to include VECTOR support
 *
 * @param {Sequelize} sequelize - The Sequelize instance to patch
 * @param {Object} DataTypes - Sequelize DataTypes object
 */
export function registerVectorType(sequelize, DataTypes) {
  // Add VECTOR to DataTypes if not already present
  if (!DataTypes.VECTOR) {
    DataTypes.VECTOR = VECTOR;
  }

  // Register type parser for pg driver
  const pg = sequelize.connectionManager.lib;
  if (pg && pg.types) {
    // pgvector uses OID 16385+ (custom types)
    // We'll handle parsing in the model getter instead
  }

  return DataTypes;
}

/**
 * Creates a Sequelize column definition for a vector field
 *
 * @param {number} dimensions - Number of dimensions
 * @param {Object} options - Additional column options
 * @returns {Object} Sequelize column definition
 */
export function vectorColumn(dimensions = 1536, options = {}) {
  const vectorType = VECTOR(dimensions);

  return {
    type: `VECTOR(${dimensions})`,
    allowNull: options.allowNull !== false,
    defaultValue: options.defaultValue || null,

    // Custom getter to parse vector from database
    get() {
      const rawValue = this.getDataValue(options.field || 'embedding');
      return vectorType.parse(rawValue);
    },

    // Custom setter to format vector for database
    set(value) {
      if (value !== null && value !== undefined) {
        vectorType.validate(value);
      }
      this.setDataValue(options.field || 'embedding', value);
    },

    ...options
  };
}

export default VECTOR;
