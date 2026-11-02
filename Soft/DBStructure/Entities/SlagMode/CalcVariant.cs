using System;
using System.Collections.Generic;
using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace DBStructure.Entities.SlagMode
{
    public class CalcVariant
    {
        #region Other
        [Key]
        [DatabaseGenerated(DatabaseGeneratedOption.Identity)]
        public int VariantId { get; set; }
        public int UserId { get; set; }
        public int BfId { get; set; }
        public DateTime CalcDate { get; set; }
        public DateTime? SaveTime { get; set; }
        public required string VariantName { get; set; }
        public bool IsImport { get; set; }
        #endregion

        public int Revision { get; set; } = 1;
        public string? CalculationJson { get; set; }
        public string? SnapshotJson { get; set; }

        #region Coke
        public float? CokeConsumption { get; set; }
        public float? CokeSContent { get; set; }
        public float? CokeAshAmount { get; set; }
        public float? CokeAshCaOContent { get; set; }
        public float? CokeAshSiO2Content { get; set; }
        public float? CokeAshAl2O3Content { get; set; }
        public float? CokeAshMgOContent { get; set; }
        #endregion

        #region Slag
        public float? SlagSContent { get; set; }
        public float? SlagCaOContent { get; set; }
        public float? SlagSiO2Content { get; set; }
        public float? SlagTiO2Content { get; set; }
        public float? SlagAl2O3Content { get; set; }
        public float? SlagMgOContent { get; set; }
        #endregion

        #region Castiron
        public float? CiTemperature { get; set; }
        public float? CiSiContent { get; set; }
        public float? CiSContent { get; set; }
        public float? CiMnContent { get; set; }
        public float? CiCContent { get; set; }
        public float? CiTiContent { get; set; }
        public float? CiCrContent { get; set; }
        #endregion

        #region Relations
        public required BlastFurnace BlastFurnace { get; set; }
        
        public int? ParentId { get; set; }
        public CalcVariant? Parent { get; set; }
        public List<CalcVariant> Children { get; set; } = new();

        public required List<ComponentVariant> ComponentVariants { get; set; }
        #endregion
    }
}
